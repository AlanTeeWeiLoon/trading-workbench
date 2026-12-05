import { useEffect, useMemo, useState } from 'react'
import { fresh, getPositionAnalysis, refreshPositionAnalysis } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useLocalState } from '../../hooks/usePersistentState'
import { focusAnchor } from '../../lib/focusAnchor'
import { pushToast } from '../../lib/toast'
import type { Account, PaAction, PositionAnalysis } from '../../types'
import { Collapse, DisclosureButton } from '../ui/Disclosure'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { ACTION, PositionCard } from './PositionCard'

/* Position Analyzer: every holding's trend, whether it's a long-term or a
 * speculative holding, the action (Sell / Watch / Review / Add / Hold) and the
 * proof behind it - each read marked Measured (it changed results when tested)
 * or Background (shown for context, it never moves the action). Backend:
 * services/position_analyzer.py; it re-reads hourly and pushes a phone note +
 * a Daily Review task when an action changes. */

const ORDER: PaAction[] = ['SELL', 'REVIEW', 'WATCH', 'ADD', 'HOLD', 'NO_DATA']

const ago = (iso: string | null) => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export function PositionAnalyzer({ account: appAccount, focusId }: { account: Account; focusId?: string }) {
  // a Daily Review link names the account: '#/account/analyzer/real-US.COIN'
  const linked = focusId?.match(/^(paper|real)-/)?.[1] as Account | undefined
  const focusCode = focusId?.replace(/^(paper|real)-/, '')
  // starts on the app's account (the Paper | Real switch remounts this page);
  // its own tabs still flip it for a quick look at the other one
  const [account, setAccount] = useState<Account>(linked ?? appAccount)
  useEffect(() => {
    if (linked) setAccount(linked)
  }, [linked, setAccount])
  const [filter, setFilter] = useState<PaAction | 'ALL'>('ALL')
  // which cards are open: Detailed starts with all of them, Compact with none
  // (or the one a link pointed at); opening a card closes the others
  const [openCards, setOpenCards] = useState<'all' | string[]>('all')
  const [view, setView] = useLocalState<'detailed' | 'compact'>('analyzer.view', window.matchMedia('(max-width: 640px)').matches ? 'compact' : 'detailed')
  useEffect(() => setOpenCards(focusCode ? [focusCode] : view === 'detailed' ? 'all' : []), [view, focusCode])
  const [kick, setKick] = useState(0)
  const [polling, setPolling] = useState(false)
  const data = usePolling(() => getPositionAnalysis(account), polling ? 3_000 : 60_000, [account, kick, polling])
  const d = data.data
  useEffect(() => {
    if (d) setPolling(d.running)
  }, [d])
  useEffect(() => {
    if (focusId && d?.reviews.length) return focusAnchor(focusId)
  }, [focusId, d?.reviews.length])

  const refresh = async () => {
    try {
      await refreshPositionAnalysis(account)
      setPolling(true)
      setKick((k) => k + 1)
    } catch (e) {
      pushToast(`Couldn't start it: ${(e as Error).message}`)
    }
  }
  const onChanged = () => {
    setPolling(true)
    fresh(() => setKick((k) => k + 1))
  }

  const reviews = useMemo(
    () => [...(d?.reviews ?? [])].sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.code.localeCompare(b.code)),
    [d],
  )
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of reviews) c[r.action] = (c[r.action] ?? 0) + 1
    return c
  }, [reviews])
  const dirs = useMemo(() => {
    const out = { up: 0, flat: 0, down: 0, long: 0, spec: 0 }
    for (const r of reviews) {
      if (r.trend) out[r.trend.direction]++
      if (r.kind) out[r.kind]++
    }
    return out
  }, [reviews])
  const shown = filter === 'ALL' ? reviews : reviews.filter((r) => r.action === filter)
  const read = dirs.up + dirs.flat + dirs.down

  return (
    <div className="space-y-4">
      {/* One panel: the summary, the toolbar that filters / shapes the cards, then the cards themselves */}
      <section className="overflow-hidden rounded-2xl border border-hairline bg-surface">
        <div className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-1.5 text-[16px] font-bold text-ink">
              Position Analyzer
              {reviews.length > 0 && (<InfoTip
                maxWidth="22rem"
                content={`Every holding read by fixed rules from the app's own data: chart trend, Morningstar moat, financials, fair value, earnings, Insight calls, Signal Summary and big-money flow.
**Long-Term:** a moat, profitable and cash-generating. Dips are held.
**Speculative:** everything else. Sold when the close is below a falling 200-day.
**Measured** reads changed results when tested. **Background** reads are context only.
Re-read every hour. A new Sell / Review / Add sends a phone notification and a Daily Review task.`}
              />)}
            </h2>
            <p className="text-[12px] text-ink-muted">
              {d ? `Updated ${ago(d.updated_at)}` : 'Loading…'}
              {polling && ' · reading positions…'}
            </p>
          </div>
          <div className="flex rounded-lg border border-hairline bg-page p-0.5 text-[12px]" role="tablist" aria-label="Account">
            {(['paper', 'real'] as const).map((a) => (
              <button
                key={a}
                type="button"
                role="tab"
                aria-selected={account === a}
                onClick={() => setAccount(a)}
                className={`rounded-md px-3 py-1 font-semibold ${account === a ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}
              >
                {a === 'paper' ? 'Paper' : 'Real'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={polling}
            className="rounded-lg border border-brand/40 bg-brand/10 px-3 py-1.5 text-[12.5px] font-semibold text-brand hover:bg-brand/20 disabled:opacity-50"
          >
            {polling ? 'Reading…' : '↻ Re-Read'}
          </button>
        </div>

        {read > 0 && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex justify-between text-[11.5px] text-ink-muted">
                <span>Trend</span>
                <span className="tabular-nums">
                  <b className="text-up">{dirs.up} up</b> · {dirs.flat} sideways · <b className="text-down">{dirs.down} down</b>
                </span>
              </div>
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {dirs.up > 0 && <span className="rounded-full bg-up" style={{ flex: dirs.up }} />}
                {dirs.flat > 0 && <span className="rounded-full bg-ink-muted/40" style={{ flex: dirs.flat }} />}
                {dirs.down > 0 && <span className="rounded-full bg-down" style={{ flex: dirs.down }} />}
              </div>
            </div>
            <div>
              <div className="mb-1.5 flex justify-between text-[11.5px] text-ink-muted">
                <span>Type</span>
                <span className="tabular-nums">
                  <b className="text-brand">{dirs.long} long-term</b> · <b className="text-warn">{dirs.spec} speculative</b>
                </span>
              </div>
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {dirs.long > 0 && <span className="rounded-full bg-brand" style={{ flex: dirs.long }} />}
                {dirs.spec > 0 && <span className="rounded-full bg-warn" style={{ flex: dirs.spec }} />}
              </div>
            </div>
          </div>
        )}

        </div>
        {reviews.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline bg-page/40 px-4 py-2.5">
            <span className="mr-1 text-[11.5px] font-semibold text-ink-muted">
              Showing <b className="tabular-nums text-ink">{shown.length}</b> of {reviews.length}
            </span>
            {(['ALL', ...ORDER] as const).filter((a) => a === 'ALL' || counts[a]).map((a) => {
              const on = filter === a
              const color = a === 'ALL' ? 'var(--color-brand)' : ACTION[a].color
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => setFilter(a)}
                  className="rounded-full px-3 py-1 text-[12px] font-semibold transition-colors"
                  style={{
                    color: on ? color : undefined,
                    background: on ? `color-mix(in srgb, ${color} 16%, transparent)` : undefined,
                    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} ${on ? 45 : 18}%, transparent)`,
                  }}
                >
                  {a === 'ALL' ? 'All' : ACTION[a].label} <span className="tabular-nums opacity-70">{a === 'ALL' ? reviews.length : counts[a]}</span>
                </button>
              )
            })}
            <div className="ml-auto flex rounded-lg border border-hairline bg-page p-0.5 text-[11.5px]" role="tablist" aria-label="Card view">
              {(['detailed', 'compact'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-md px-2.5 py-1 font-semibold ${view === v ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}
                >
                  {v === 'detailed' ? '▦ Detailed' : '☰ Compact'}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="@container space-y-4 border-t border-hairline bg-page/60 p-3 sm:p-4">
          {data.error && !d && <p className="rounded-xl border border-hairline bg-surface p-4 text-[13px] text-down">Couldn't load the analysis: {data.error}</p>}
          {!d && !data.error && (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => <SkeletonBar key={i} className="h-24 w-full rounded-xl" />)}
            </div>
          )}
          {d && reviews.length === 0 && (
            <div className="rounded-xl border border-hairline bg-surface p-6 text-center text-[13px] text-ink-muted">
              {polling ? 'Reading your positions…' : 'No analysis yet for this account.'}
              {!polling && (
                <button type="button" onClick={refresh} className="ml-2 font-semibold text-brand hover:underline">Read Them Now</button>
              )}
            </div>
          )}
          {/* two closed cards a row once the list is 56rem+ wide; an opened card takes the whole row so its chart, score and tiles sit side by side (dense flow pulls the closed ones up to pair) */}
          <ul className="@container grid grid-flow-row-dense grid-cols-1 items-start gap-4 @4xl:grid-cols-2">
            {shown.map((r, i) => (
              <PositionCard
                key={`${r.account}-${r.code}`}
                r={r}
                account={account}
                onChanged={onChanged}
                rules={d?.measured ?? {}}
                flowNote={d?.flow_rule.text ?? ''}
                index={i}
                compact={view === 'compact'}
                open={openCards === 'all' ? true : openCards.includes(r.code)}
                onOpenChange={(o) =>
                  setOpenCards((cur) =>
                    o
                      ? [r.code] // one card open at a time, like Strategies
                      : (cur === 'all' ? shown.map((x) => x.code) : cur).filter((c) => c !== r.code),
                  )
                }
              />
            ))}
          </ul>
        </div>
        {d && reviews.length > 0 && <HowTested d={d} />}
      </section>
    </div>
  )
}

function HowTested({ d }: { d: PositionAnalysis }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="border-t border-hairline px-4 py-3">
      <DisclosureButton open={open} onToggle={() => setOpen((o) => !o)}>
        <span className="text-[13px] font-semibold text-ink">How These Rules Were Tested</span>
      </DisclosureButton>
      <Collapse open={open}>
        <div className="space-y-2 pt-2 text-[12.5px] leading-relaxed text-ink-2">
          {d.measured.spec_exit && <p><b className="text-ink">Speculative exit:</b> {d.measured.spec_exit.text}</p>}
          {d.measured.core_hold && <p><b className="text-ink">Long-term hold:</b> {d.measured.core_hold.text}</p>}
          {d.measured.after_break && <p><b className="text-ink">After a break:</b> {d.measured.after_break.text}</p>}
          <p><b className="text-ink">Big money:</b> {d.flow_rule.text}</p>
          <p><b className="text-ink">Add:</b> only when the Signal Summary says READY: a strategy with at least 100 backtest trades and a proven average gain just fired, and the price is at or below fair value.</p>
          <p className="text-ink-muted">Caveat: the history only holds stocks still listed today. Stocks that collapsed and were delisted are missing, which flatters holding. Every number comes from the app's cached daily bars, 2016–2026.</p>
        </div>
      </Collapse>
    </section>
  )
}
