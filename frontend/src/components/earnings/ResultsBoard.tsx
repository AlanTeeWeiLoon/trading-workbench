import { useCallback, useEffect, useMemo, useState } from 'react'
import { getEarningsDigests, pruneEarningsDigest, startEarningsDigests } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { usePersistentState } from '../../hooks/usePersistentState'
import type { Account, EarningsCalItem, EarningsDigest, EarningsDigestPoint, EarningsDigestStatus } from '../../types'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { VERDICT_META, pctFrac, saneSurprise } from './verdict'

// Earnings → Results: every name that has reported this week, in one view —
// the beat / miss numbers moomoo gives, and Claude's key points (results,
// guidance, reaction, what the sources said, what to watch) once asked for.
// Key points run through the user's own Claude subscription (never billed —
// services/earnings_digest.py), one at a time, number-checked; saved per
// report, so each report is analysed once.

type Scope = 'mine' | 'notable' | 'all'
const POLL_MS = 4000
/** Cards shown before "Show all", so the week's calendar stays in reach. */
const FOLD = 6

const TOPIC_TONE: Record<EarningsDigestPoint['topic'], string> = {
  Results: 'text-[#4f9cf0]',
  Guidance: 'text-[#9a6cff]',
  Reaction: 'text-warn',
  Sources: 'text-[#46b3a3]',
  Watch: 'text-[#ec6fae]',
}
export const GUIDANCE: Record<string, { label: string; cls: string } | null> = {
  raised: { label: 'Guidance Raised', cls: 'border-up/50 bg-up/10 text-up' },
  cut: { label: 'Guidance Cut', cls: 'border-down/50 bg-down/10 text-down' },
  maintained: { label: 'Guidance Kept', cls: 'border-hairline bg-page text-ink-2' },
  none: null,
  unknown: null,
}
const TONE_BAR = { bullish: 'bg-up', bearish: 'bg-down', mixed: 'bg-warn' } as const

const day = (s: string | null) => (s ? new Date(s.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')
const busy = (d?: EarningsDigest) => !!d && d.status !== 'done' && d.status !== 'error'
/** A saved digest that belongs to an older report than the one on the board. */
const stale = (d: EarningsDigest | undefined, it: EarningsCalItem) =>
  !!d && d.status === 'done' && !!it.date && (d.report_date ?? '') < it.date.slice(0, 10)

function Spinner() {
  return <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden />
}

function ResultCard({
  item,
  digest,
  account,
  canAsk,
  onAsk,
  onPick,
}: {
  item: EarningsCalItem
  digest?: EarningsDigest
  account: Account
  canAsk: boolean
  onAsk: (force: boolean) => void
  onPick: () => void
}) {
  const v = VERDICT_META[item.verdict] ?? VERDICT_META.reported
  const es = saneSurprise(item.eps_surprise_pct, item.eps_predict)
  const rs = saneSurprise(item.revenue_surprise_pct, item.revenue_predict)
  const ans = digest?.status === 'done' && !stale(digest, item) ? digest.answer : null
  const [more, setMore] = useState(false)
  const g = ans ? GUIDANCE[ans.guidance] : null
  const pts = ans?.points ?? []
  const tag = item.held ? { t: 'Held', c: 'bg-brand/15 text-brand' } : item.watched ? { t: 'Watchlist', c: 'bg-[#3987e5]/15 text-[#6aa6f0]' } : { t: 'Notable', c: 'bg-hairline text-ink-muted' }
  return (
    <article className="ui-rise relative flex flex-col overflow-hidden rounded-xl border border-hairline bg-surface/70">
      {ans && <span className={`absolute inset-y-0 left-0 w-1 ${TONE_BAR[ans.tone]}`} aria-hidden />}
      <header className="flex items-start gap-2 px-3.5 pt-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <a href={stockHref(item.code, account)} className="text-[15px] font-bold text-ink ticker-link">
              {displayCode(item.code)}
            </a>
            <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${tag.c}`}>{tag.t}</span>
            <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold ${v.cls}`}>{v.label}</span>
          </div>
          <p className="truncate text-[11.5px] text-ink-muted">
            {item.name ?? ''}
            {item.period ? ` · ${item.period}` : ''} · {day(item.date)}
            {item.timing === 'before' ? ' before open' : item.timing === 'after' ? ' after close' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onPick}
          title="Full detail: surprise, YoY, reaction history, analyst targets"
          className="shrink-0 cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-edge hover:text-ink"
        >
          Detail
        </button>
      </header>

      {/* the numbers: EPS and revenue vs consensus */}
      <div className="mt-2 grid grid-cols-2 gap-2 px-3.5">
        {(
          [
            ['EPS', item.eps_actual, item.eps_predict, item.eps_beat, es],
            ['Revenue', item.revenue_actual, item.revenue_predict, item.revenue_beat, rs],
          ] as const
        ).map(([label, act, est, beat, sur]) => {
          const flat = sur != null && Math.abs(sur) < 0.0005 // a hair either way reads as in line
          return (
          <div key={label} className="rounded-lg bg-page/60 px-2.5 py-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
            <p className={`text-[13px] font-bold tabular-nums ${beat == null || flat ? 'text-ink-2' : beat ? 'text-up' : 'text-down'}`}>
              {flat ? 'In line' : beat == null ? (act == null ? '—' : 'Reported') : beat ? 'Beat' : 'Miss'}
              {sur != null && !flat && <span className="ml-1 text-[11.5px] font-semibold">{pctFrac(sur, 1)}</span>}
            </p>
            {act != null && est != null && label === 'EPS' && (
              <p className="text-[10.5px] tabular-nums text-ink-muted">
                {act.toFixed(2)} vs {est.toFixed(2)} est
              </p>
            )}
          </div>
          )
        })}
      </div>

      {/* key points */}
      <div className="mt-2.5 flex-1 border-t border-hairline px-3.5 py-2.5">
        {ans ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {g && <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold ${g.cls}`}>{g.label}</span>}
              <p className="text-[12.5px] font-semibold leading-snug text-ink [text-wrap:balance]">{ans.headline}</p>
            </div>
            <ul className="mt-1.5 space-y-1">
              {pts.slice(0, 3).map((p, i) => (
                <Point key={i} p={p} />
              ))}
            </ul>
            {pts.length > 3 && (
              <>
                <Collapse open={more}>
                  <ul className="mt-1 space-y-1">
                    {pts.slice(3).map((p, i) => (
                      <Point key={i} p={p} />
                    ))}
                  </ul>
                </Collapse>
                <button type="button" onClick={() => setMore((m) => !m)} className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-ink-2">
                  <ExpandIcon open={more} size="sm" />
                  {more ? 'Less' : `${pts.length - 3} more`}
                </button>
              </>
            )}
            <p className="mt-1.5 flex items-center gap-2 text-[10px] text-ink-muted">
              Key points by Claude from public data{digest!.removed ? ` · ${digest!.removed} unbacked statement${digest!.removed === 1 ? '' : 's'} removed` : ''}
              <button type="button" onClick={() => onAsk(true)} disabled={!canAsk} className="ml-auto cursor-pointer font-semibold hover:text-ink-2 disabled:cursor-default disabled:opacity-50" title="Ask again (uses one of today's runs)">
                ↻ Refresh
              </button>
            </p>
          </>
        ) : busy(digest) ? (
          <p className="flex items-center gap-2 text-[12px] text-ink-muted">
            <Spinner />
            {digest!.status === 'queued' ? 'Waiting its turn…' : digest!.status === 'gathering' ? 'Gathering the report, headlines and source calls…' : 'Claude is reading it…'}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onAsk(stale(digest, item))}
              disabled={!canAsk}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-brand/50 bg-brand/10 px-3 py-1 text-[12px] font-semibold text-brand transition hover:bg-brand/20 disabled:cursor-default disabled:opacity-50"
            >
              ✦ Key Points
            </button>
            <span className="text-[11px] text-ink-muted">
              {digest?.status === 'error' ? <span className="text-down">Last try failed: {digest.error}</span> : stale(digest, item) ? 'New report since the last key points' : 'Results, guidance, reaction, what sources say'}
            </span>
          </div>
        )}
      </div>
    </article>
  )
}

export function Point({ p }: { p: EarningsDigestPoint }) {
  return (
    <li className="text-[12px] leading-snug text-ink-2">
      <span className={`mr-1 text-[10px] font-bold uppercase tracking-wider ${TOPIC_TONE[p.topic]}`}>{p.topic}</span>
      {p.text}
    </li>
  )
}

export function ResultsBoard({
  items,
  account,
  onPick,
}: {
  /** this week's board items; only the reported ones show */
  items: EarningsCalItem[]
  account: Account
  onPick: (it: EarningsCalItem) => void
}) {
  const [scope, setScope] = usePersistentState<Scope>('earnings.resultsScope', 'mine')
  const [open, setOpen] = usePersistentState('earnings.resultsOpen', true)
  const reported = useMemo(
    () =>
      items
        .filter((it) => it.released)
        // yours first, then by date (newest first)
        .sort((a, b) => Number(b.held) - Number(a.held) || Number(b.watched) - Number(a.watched) || (b.date ?? '').localeCompare(a.date ?? '')),
    [items],
  )
  const mineN = reported.filter((it) => it.held || it.watched).length
  const shown = reported.filter((it) => (scope === 'all' ? true : scope === 'mine' ? it.held || it.watched : !it.held && !it.watched))
  const codes = useMemo(() => reported.map((it) => it.code), [reported])

  const [all, setAll] = useState(false)
  const [digests, setDigests] = useState<Record<string, EarningsDigest>>({})
  const [status, setStatus] = useState<EarningsDigestStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!codes.length) return
    try {
      const r = await getEarningsDigests(codes)
      // Key points live until the stock's next report: one that belongs to an
      // earlier report than the board's is deleted, not kept (the owner's rule)
      const items = { ...r.items }
      for (const it of reported) {
        const d = items[it.code]
        if (d && (d.status === 'done' || d.status === 'error') && it.date && (d.report_date ?? '') < it.date.slice(0, 10)) {
          delete items[it.code]
          pruneEarningsDigest(it.code, it.date.slice(0, 10)).catch(() => {})
        }
      }
      setDigests(items)
      setStatus(r.status)
    } catch {
      /* the board still works without key points */
    }
  }, [codes, reported])
  useEffect(() => {
    void load()
  }, [load])
  // poll while anything is queued / running
  const anyBusy = Object.values(digests).some((d) => busy(d))
  useEffect(() => {
    if (!anyBusy) return
    const t = window.setInterval(() => void load(), POLL_MS)
    return () => window.clearInterval(t)
  }, [anyBusy, load])

  const ask = async (list: string[], force = false) => {
    setErr(null)
    try {
      const r = await startEarningsDigests(list, force)
      setStatus(r.status)
      await load()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  if (!reported.length) return null
  const missing = shown.filter((it) => {
    const d = digests[it.code]
    return !d || d.status === 'error' || stale(d, it)
  })
  const left = status ? Math.max(0, status.cap - status.used_today) : 0
  const canAsk = !!status?.ready && left > 0

  return (
    <section className="rounded-xl border border-hairline bg-surface/40">
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex cursor-pointer items-center gap-2 text-left">
          <ExpandIcon open={open} size="sm" />
          <span className="text-[15px] font-semibold text-ink">Results In</span>
          <span className="text-[12px] tabular-nums text-ink-muted">
            {reported.length} reported · {mineN} yours
          </span>
        </button>
        {open && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-hairline bg-page/60 p-0.5">
              {(
                [
                  ['mine', 'Yours', mineN],
                  ['notable', 'Notable', reported.length - mineN],
                  ['all', 'All', reported.length],
                ] as const
              ).map(([id, label, n]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scope === id}
                  onClick={() => setScope(id)}
                  className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold transition ${scope === id ? 'bg-ink text-page' : 'text-ink-muted hover:text-ink-2'}`}
                >
                  {label} <span className="tabular-nums opacity-70">{n}</span>
                </button>
              ))}
            </div>
            {missing.length > 0 && (
              <button
                type="button"
                onClick={() => void ask(missing.map((it) => it.code), missing.some((it) => stale(digests[it.code], it)))}
                disabled={!canAsk}
                title={status && !status.ready ? status.reason ?? '' : `Queues key points for ${Math.min(missing.length, left)} name(s), one at a time`}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3 py-1 text-[12px] font-semibold text-on-brand transition hover:brightness-110 disabled:cursor-default disabled:opacity-50"
              >
                ✦ Key Points for {missing.length === shown.length ? 'All' : 'the Rest'} ({Math.min(missing.length, left)})
              </button>
            )}
          </div>
        )}
      </div>
      {open && (
        <div className="border-t border-hairline px-3.5 pb-3.5 pt-3">
          <p className="mb-2.5 text-[11px] text-ink-muted">
            Key points by Claude on your subscription (never billed), from moomoo's numbers, the stock's headlines and what your sources said — every number checked against the data.
            {status && (
              <>
                {' '}
                <span className="tabular-nums">
                  {status.used_today}/{status.cap} used today
                </span>
                {!status.ready && status.reason ? <span className="text-down"> · {status.reason}</span> : null}
              </>
            )}
          </p>
          {err && <p className="mb-2 rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-[12px] text-down">{err}</p>}
          {shown.length === 0 ? (
            <p className="py-6 text-center text-[12px] text-ink-muted">Nothing reported in this group yet this week.</p>
          ) : (
            <div className="@container">
              <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @6xl:grid-cols-3">
                {(all ? shown : shown.slice(0, FOLD)).map((it) => (
                  <ResultCard
                    key={it.code}
                    item={it}
                    digest={digests[it.code]}
                    account={account}
                    canAsk={canAsk}
                    onAsk={(force) => void ask([it.code], force)}
                    onPick={() => onPick(it)}
                  />
                ))}
              </div>
            </div>
          )}
          {shown.length > FOLD && (
            <button
              type="button"
              onClick={() => setAll((a) => !a)}
              className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-hairline py-1.5 text-[12px] font-semibold text-ink-2 hover:border-edge hover:text-ink"
            >
              <ExpandIcon open={all} size="sm" />
              {all ? 'Show fewer' : `Show all ${shown.length}`}
            </button>
          )}
          <p className="mt-2.5 flex items-center gap-3 text-[10.5px] text-ink-muted">
            <span>Card edge:</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-1 rounded-sm bg-up" /> good report</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-1 rounded-sm bg-warn" /> mixed</span>
            <span className="flex items-center gap-1"><span className="h-2.5 w-1 rounded-sm bg-down" /> bad</span>
          </p>
        </div>
      )}
    </section>
  )
}
