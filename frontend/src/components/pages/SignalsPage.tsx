import { useEffect, useMemo, useRef, useState } from 'react'
import { TickerPrice, useLiveQuote } from '../ui/TickerPrice'
import { PageIcon } from '../ui/PageIcon'
import { Pager, usePager } from '../ui/Pager'
import {
  addTradeChance,
  createAlert,
  getBacktestStatsByStock,
  getBacktestStatsByStrategy,
  getCandles,
  getSignalRecord,
  getTechSignals,
  lookupValuations,
  getWatchlists,
  suggestSetups,
  archiveTradeChance,
  deleteTradeChance,
  getTradeChances,
  restoreTradeChance,
  verifyTradeChances,
} from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { usePersistentState } from '../../hooks/usePersistentState'
import { suggestionKey, useHiddenToday } from '../../lib/hiddenSuggestions'
import { usePolling } from '../../hooks/usePolling'
import { useRecentValues } from '../../hooks/useRecentValues'
import { displayCode, withMarket } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import { CornerBadge } from '../ui/FreshBadge'
import { setupVerdict, SignalSummaryCard, useSignalSummary, VerdictChip } from '../stock/SignalSummary'
import { useSignalSummaries } from '../../hooks/useSignalSummaries'
import { ReadEvidencePanel } from '../trading/ReadEvidence'
import type {
  Account,
  BacktestStatByStock,
  BacktestStatByStrategy,
  SetupStage,
  SetupSuggestion,
  SignalRecord,
  SignalRecordRow,
  SuggestedStrategy,
  SummaryVerdict,
  Timeframe,
  TrackableStrategy,
  TechSignal,
  TradeChance,
  Valuation,
} from '../../types'
import { BEAR, BULL, NEUTRAL } from '../stock/TechnicalSignals'
import { bucketColor, bucketLabel, fmtPct } from '../../lib/valuation'
import { InfoTip } from '../ui/Tooltip'
import { Modal } from '../ui/Modal'
import { useTickerTags } from '../../hooks/useTickerTags'
import { StrategyChartModal, type ChartTarget } from '../strategies/ForceStrike'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { Hint } from '../ui/Hint'
import { RecentInput } from '../ui/RecentInput'
import { useConfirm } from '../ui/ConfirmDialog'
import { SearchableSelect } from '../ui/SearchableSelect'
import { OrderTicket } from '../orders/OrderTicket'
import { openTicket } from '../../lib/orderTicket'
import { TRACKABLE_STRATEGIES, strategyLabel } from '../../lib/trackable'
import { useStrategyToggles } from '../../lib/strategyToggle'
import { useSortBy } from '../../hooks/useSortBy'
import { SortTh } from '../ui/SortTh'
import { ShowMoreButton } from '../ui/ShowMore'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

const fmtPx = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
const ctxLabel = (c: string) => c.replace(/_/g, ' ').replace(/\bSMA\b/, 'SMA')
const today = () => new Date().toISOString().slice(0, 10)

const STAGE: Record<SetupStage, { label: string; cls: string; dot: string }> = {
  TRIGGERED: { label: 'Triggered', cls: 'text-up', dot: '#0ca30c' },
  ARMED: { label: 'Armed', cls: 'text-warn', dot: '#fab219' },
  WATCHING: { label: 'Watching', cls: 'text-ink-2', dot: '#3987e5' },
  FAILED: { label: 'Failed', cls: 'text-down', dot: '#d03b3b' },
  EXPIRED: { label: 'Expired', cls: 'text-ink-muted', dot: '#898781' },
  NONE: { label: 'No setup', cls: 'text-ink-muted', dot: '#898781' },
}

// History reason (why a chance was archived).
const OUTCOME: Record<string, { label: string; cls: string }> = {
  traded: { label: '✓ Traded', cls: 'border-up/50 text-up' },
  removed: { label: 'Removed', cls: 'border-edge text-ink-muted' },
  failed: { label: 'Failed', cls: 'border-down/50 text-down' },
  expired: { label: 'Expired', cls: 'border-edge text-ink-muted' },
  // Retired automatically by a verify (an untraded TRIGGERED signal).
  stopped: { label: 'Stopped Out', cls: 'border-down/50 text-down' },
  target: { label: 'Hit Target', cls: 'border-up/50 text-up' },
}

// Strategies the Signals page can track (backend TradeChanceIn.strategy_id).
const STRATEGIES = TRACKABLE_STRATEGIES

function StrategyChip({ id }: { id: string }) {
  const s = STRATEGIES.find((x) => x.id === id)
  return (
    <span
      title={s?.label ?? id}
      className="rounded border border-[#3987e5]/40 bg-[#3987e5]/[0.08] px-1.5 py-px text-[10.5px] font-semibold text-[#8db8ef]"
    >
      {s?.short ?? id}
    </span>
  )
}

/** One shape for every strategy's plan, so the card and table don't care
 *  whether it came from a Force Strike match or a Bounce / BFB SignalPlan. */
type CardPlan = {
  long: boolean
  entry: number
  stop: number
  target: number | null
  targetR: number
  signalDate: string
  entryLabel: string
  stopLabel: string
  footer: string
  contexts: string[]
}

function planOf(c: TradeChance): CardPlan | null {
  const p = c.state.plan
  if (p) {
    const long = p.direction === 'LONG'
    return {
      long,
      entry: p.entry,
      stop: p.stop,
      target: p.target,
      targetR: p.target_r,
      signalDate: p.signal_date,
      entryLabel: p.entry_mode === 'close' ? 'Entry (close)' : 'Entry (fill)',
      stopLabel: long ? 'Stop (below swing)' : 'Stop (above swing)',
      footer: `${p.label} \u00b7 signal ${p.signal_date}${p.fill_date ? ` \u00b7 filled ${p.fill_date}` : ''}`,
      contexts: p.contexts,
    }
  }
  const m = c.state.match
  if (!m) return null
  return {
    long: true,
    entry: m.close,
    stop: m.strike_low,
    target: m.target ?? null,
    targetR: 2,
    signalDate: m.exe_date,
    entryLabel: 'Entry (EXE close)',
    stopLabel: 'Stop (below strike)',
    footer: `${(m.exe_bar || '').replace(/_/g, ' ')} on ${m.exe_date}`,
    contexts: m.contexts,
  }
}

/** Signed R, e.g. +2.5R / -1R. */
const fmtR = (r: number) => `${r > 0 ? '+' : r < 0 ? '\u2212' : ''}${Math.abs(r).toFixed(r % 1 === 0 ? 0 : 2)}R`

const RESULT: Record<string, { label: string; cls: string }> = {
  target: { label: 'Target', cls: 'border-up/50 text-up' },
  stop: { label: 'Stop', cls: 'border-down/50 text-down' },
  timeout: { label: 'Timeout', cls: 'border-edge text-ink-2' },
}

/** A signal's scored result, or "Following" while a filled one is open. */
function ResultChip({ c }: { c: TradeChance }) {
  if (c.result && c.result_r != null) {
    const m = RESULT[c.result]
    return (
      <span
        title={`${m.label}${c.result_date ? ` on ${c.result_date}` : ''}`}
        className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-semibold tabular-nums ${
          c.result === 'timeout' ? (c.result_r > 0 ? 'border-up/40 text-up' : 'border-down/40 text-down') : m.cls
        }`}
      >
        {fmtR(c.result_r)} · {m.label}
      </span>
    )
  }
  if (c.state.stage === 'TRIGGERED')
    return (
      <span
        title="Filled; still being followed to its stop, target or the timeout"
        className="whitespace-nowrap rounded-full border border-dashed border-edge px-2 py-0.5 text-[12px] text-ink-muted"
      >
        Following…
      </span>
    )
  return null
}

/** History's outcome and scored result as ONE single-line pill: "✓ Traded ·
 *  −1R Stop", "Stopped Out · −1R", "✓ Traded · Following…". The word is
 *  dropped where the outcome already says it (Stopped Out / Hit Target), and
 *  the pill takes the result's colour once it has one. */
function OutcomeChip({ chance: c, o }: { chance: TradeChance; o: { label: string; cls: string } }) {
  const scored = c.result && c.result_r != null ? RESULT[c.result] : null
  const following = !scored && c.state.stage === 'TRIGGERED'
  const said = (c.outcome === 'stopped' && c.result === 'stop') || (c.outcome === 'target' && c.result === 'target')
  const cls = scored
    ? c.result === 'timeout'
      ? (c.result_r ?? 0) > 0
        ? 'border-up/50 text-up'
        : 'border-down/50 text-down'
      : scored.cls
    : o.cls
  const title = [
    o.label.replace('✓ ', ''),
    scored ? `${fmtR(c.result_r!)} (${scored.label}${c.result_date ? ` on ${c.result_date}` : ''})` : null,
    following ? 'filled, still followed to its stop, target or the timeout' : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-semibold tabular-nums ${cls}`}>
      {o.label}
      {scored && (
        <>
          <span className="opacity-50">·</span>
          {fmtR(c.result_r!)}
          {!said && <span className="font-medium opacity-80">{scored.label}</span>}
        </>
      )}
      {following && (
        <>
          <span className="opacity-50">·</span>
          <span className="font-medium text-ink-muted">Following…</span>
        </>
      )}
    </span>
  )
}

/** Combine per-strategy rows into one "All strategies" row. */
function totalRow(rows: SignalRecordRow[]): SignalRecordRow {
  const sum = (k: keyof SignalRecordRow) => rows.reduce((a, r) => a + (r[k] as number), 0)
  const resolved = sum('resolved')
  const wins = sum('wins')
  const total = Math.round(sum('total_r') * 100) / 100
  return {
    strategy_id: 'all',
    signals: sum('signals'),
    open: sum('open'),
    resolved,
    wins,
    losses: sum('losses'),
    targets: sum('targets'),
    stops: sum('stops'),
    timeouts: sum('timeouts'),
    win_rate: resolved ? wins / resolved : null,
    avg_r: resolved ? total / resolved : null,
    total_r: total,
  }
}

function RecordCard({ r }: { r: SignalRecordRow }) {
  const name = r.strategy_id === 'all' ? 'All Strategies' : (STRATEGIES.find((x) => x.id === r.strategy_id)?.label ?? r.strategy_id)
  const wr = r.win_rate
  const seg = (n: number) => (r.resolved ? `${(n / r.resolved) * 100}%` : '0%')
  return (
    <div className={`rounded-xl border p-3 ${r.strategy_id === 'all' ? 'border-edge bg-page/60' : 'border-hairline bg-surface'}`}>
      <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{name}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <span className={`text-2xl font-semibold tabular-nums ${wr == null ? 'text-ink-muted' : wr >= 0.5 ? 'text-up' : 'text-ink'}`}>
          {wr == null ? '\u2014' : `${Math.round(wr * 100)}%`}
        </span>
        <span className="text-[11px] text-ink-muted">win rate</span>
        {r.avg_r != null && (
          <span className={`ml-auto text-sm font-semibold tabular-nums ${r.avg_r >= 0 ? 'text-up' : 'text-down'}`}>
            {fmtR(Math.round(r.avg_r * 100) / 100)}
            <span className="ml-0.5 text-[10px] font-normal text-ink-muted">avg</span>
          </span>
        )}
      </div>
      {/* target / timeout / stop mix of the decided signals */}
      <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
        <span style={{ width: seg(r.targets) }} className="bg-up" />
        <span style={{ width: seg(r.timeouts) }} className="bg-ink-muted/60" />
        <span style={{ width: seg(r.stops) }} className="bg-down" />
      </div>
      <p className="mt-1.5 text-[11px] tabular-nums text-ink-muted">
        {r.wins}W · {r.losses}L
        {r.open > 0 && <> · {r.open} open</>}
        <span className="float-right">total {fmtR(r.total_r)}</span>
      </p>
    </div>
  )
}

/** The page's own track record: every tracked signal that filled, scored to
 *  target / stop / timeout in R. "Traded" narrows it to the ones you took. */
/** A section title that expands / collapses its section. */
function SectionToggle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="group flex cursor-pointer items-center gap-1.5 uppercase tracking-wider hover:text-ink-2"
    >
      {children}
      <ExpandIcon open={open} size="sm" className="ml-auto" />
    </button>
  )
}

function SignalRecordPanel({ record }: { record: SignalRecord | null }) {
  const [view, setView] = useState<'all' | 'traded'>('all')
  const [open, setOpen] = usePersistentState('signals.record.open', true)
  if (!record) return <SkeletonBar className="h-24 w-full" />
  const rows = view === 'all' ? record.all : record.traded
  const h = record.horizon
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
          <SectionToggle open={open} onToggle={() => setOpen((v) => !v)}>
            Signal Record
          </SectionToggle>
          {record.all.length > 0 && (<InfoTip
            content={`Every tracked signal that filled, scored the same way whether you took it or not: target first = +target R, stop first = \u22121R, neither within ${h.DAY ?? 40} daily / ${h.WEEK ?? 12} weekly bars = the R at that bar's close. A bar touching both counts as the stop. Win = a positive result.`}
          />)}
        </h3>
        <div className={`ml-auto inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs ${open ? '' : 'hidden'}`}>
          {(
            [
              ['all', 'All Signals'],
              ['traded', 'Traded Only'],
            ] as const
          ).map(([v, lbl]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold ${
                view === v ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
      {!open ? null : rows.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-5 text-sm text-ink-muted">
          {view === 'traded'
            ? 'No signals marked Traded yet. Use \u201c\u2713 Mark as traded\u201d on a live signal and its result is followed here.'
            : 'No filled signals yet. A tracked signal is scored once it fills and reaches its stop, its target, or the timeout.'}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {rows.length > 1 && <RecordCard r={totalRow(rows)} />}
          {rows.map((r) => (
            <RecordCard key={r.strategy_id} r={r} />
          ))}
        </div>
      )}
    </section>
  )
}

// ---- Phase 4: price alerts at a signal's levels ------------------------------

type AlertLevel = { key: string; label: string; value: number; type: 'PRICE_UP' | 'PRICE_DOWN' }

/** The levels worth a moomoo reminder for a chance, by stage:
 *  filled  -> stop and target
 *  armed   -> the entry trigger and the stop (Bounce / BFB order), or for a
 *             Force Strike waiting on its EXE: back inside the range / trap low */
function alertLevels(c: TradeChance): AlertLevel[] {
  const st = c.state
  const up = 'PRICE_UP' as const
  const down = 'PRICE_DOWN' as const
  if (st.stage === 'TRIGGERED') {
    const p = planOf(c)
    if (!p) return []
    const out: AlertLevel[] = [{ key: 'stop', label: 'Stop', value: p.stop, type: p.long ? down : up }]
    if (p.target != null) out.push({ key: 'target', label: `Target ${p.targetR}R`, value: p.target, type: p.long ? up : down })
    return out
  }
  if (st.stage === 'ARMED' && st.plan) {
    const long = st.plan.direction === 'LONG'
    return [
      { key: 'entry', label: `Entry trigger (${long ? 'buy' : 'sell'}-stop)`, value: st.plan.planned_entry, type: long ? up : down },
      { key: 'stop', label: 'Stop', value: st.plan.stop, type: long ? down : up },
    ]
  }
  if (st.stage === 'ARMED' && st.mother_low != null && st.strike_low != null) {
    return [
      { key: 'reclaim', label: 'Back inside the range (EXE watch)', value: st.mother_low, type: up },
      { key: 'trap', label: 'Trap low broken (setup fails)', value: st.strike_low, type: down },
    ]
  }
  return []
}

/** "🔔 Alerts": set moomoo price reminders at the signal's levels in one go.
 *  Levels that already have a matching reminder are shown as set. */
function SignalAlertsButton({ chance, compact = false }: { chance: TradeChance; compact?: boolean }) {
  const { alertsFor, refreshAlerts } = useTickerTags()
  const canWrite = useCanWrite()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const levels = alertLevels(chance)
  if (levels.length === 0) return null
  const existing = alertsFor(chance.code)
  const isSet = (l: AlertLevel) =>
    existing.some(
      (a) => a.reminder_type === l.type && a.value != null && Math.abs(a.value - l.value) / l.value < 0.002,
    )
  const allSet = levels.every(isSet)
  const short = STRATEGIES.find((x) => x.id === chance.strategy_id)?.short ?? ''
  const chosen = levels.filter((l) => !isSet(l) && picked[l.key] !== false)
  const submit = async () => {
    setBusy(true)
    let made = 0
    try {
      for (const l of chosen) {
        await createAlert({
          code: chance.code,
          reminder_type: l.type,
          freq: 'ONCE',
          value: Math.round(l.value * 100) / 100,
          note: `Signal \u00b7 ${short} ${l.label}`.slice(0, 120),
        })
        made += 1
      }
      pushToast(`Set ${made} alert${made === 1 ? '' : 's'} on ${displayCode(chance.code)}`, { tone: 'success' })
      setOpen(false)
    } catch (e) {
      pushToast(`Alert failed after ${made}: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(false)
      refreshAlerts()
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!canWrite}
        title={canWrite ? (allSet ? 'Alerts set at these levels' : 'Set moomoo price alerts at this signal\'s levels') : CANNOT_WRITE_HINT}
        className={
          compact
            ? `ml-1 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold ${allSet ? 'text-brand' : 'text-ink-2 hover:text-ink'} disabled:opacity-40`
            : `cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold ${allSet ? 'text-brand' : 'text-ink-2 hover:text-ink'} disabled:opacity-40`
        }
      >
        {compact ? '\u{1F514}' : allSet ? '\u{1F514} Alerts Set' : '\u{1F514} Alerts'}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        width="max-w-md"
        title={`Price Alerts \u00b7 ${displayCode(chance.code)}`}
        subtitle="moomoo reminders (fire once) at this signal's levels"
      >
        <ul className="space-y-2">
          {levels.map((l) => {
            const set = isSet(l)
            return (
              <li key={l.key} className="flex items-center gap-2 rounded-lg border border-hairline px-3 py-2">
                <input
                  type="checkbox"
                  disabled={set}
                  checked={set || picked[l.key] !== false}
                  onChange={(e) => setPicked((p) => ({ ...p, [l.key]: e.target.checked }))}
                  className="accent-brand"
                />
                <span className="text-sm text-ink">{l.label}</span>
                <span className="ml-auto text-sm font-semibold tabular-nums text-ink">{fmtPx(l.value)}</span>
                <span className={`text-[11px] font-semibold ${l.type === 'PRICE_UP' ? 'text-up' : 'text-down'}`}>
                  {l.type === 'PRICE_UP' ? '\u2265 rises to' : '\u2264 falls to'}
                </span>
                {set && <span className="text-[11px] text-warn">set</span>}
              </li>
            )
          })}
        </ul>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-muted hover:text-ink"
          >
            Close
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || chosen.length === 0}
            className="cursor-pointer rounded-lg bg-brand px-3 py-1 text-xs font-bold text-on-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Setting\u2026' : chosen.length ? `Set ${chosen.length} Alert${chosen.length === 1 ? '' : 's'}` : 'All Set'}
          </button>
        </div>
      </Modal>
    </>
  )
}

// ---- Phase 4: suggested setups from the watchlists ----------------------------

const SUGGEST_SHOWN = 6

/** Fresh setups on watchlist tickers that aren't tracked yet, for every
 *  trackable strategy. Read-only and cache-only on the server; tracking stays
 *  a click (one per strategy, anchored to this exact signal). */
function SuggestedSetups({ account, tracked, onTracked, show, onCount }: {
  account: Account
  tracked: string // key of the active tracked rows, so the list refreshes after a Track
  onTracked: () => void
  show: boolean // the Setups section's New tab is open (it keeps scanning while hidden, for the count)
  onCount: (n: number) => void
}) {
  const watchlists = usePolling(getWatchlists, 600_000)
  const codes = useMemo(() => {
    const s = new Set<string>()
    for (const g of watchlists.data ?? []) for (const it of g.items) s.add(it.code)
    return [...s].slice(0, 300)
  }, [watchlists.data])
  const codeKey = codes.join(',')
  const [list, setList] = useState<SetupSuggestion[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [all, setAll] = useState(false)
  const [hidden, hide, unhideAll] = useHiddenToday()
  const [showHidden, setShowHidden] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const canWrite = useCanWrite()
  useEffect(() => {
    if (!codes.length) return
    let alive = true
    setErr(null)
    suggestSetups(codes)
      .then((r) => alive && setList(r))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeKey, tracked, tick])

  const track = async (g: SetupSuggestion, s: SuggestedStrategy) => {
    if (!canWrite) {
      pushToast(CANNOT_WRITE_HINT, { tone: 'error' })
      return
    }
    const k = `${g.code}|${s.strategy_id}`
    setBusy(k)
    try {
      await addTradeChance({
        code: g.code,
        timeframe: g.timeframe,
        strategy_id: s.strategy_id,
        anchor_signal_date: s.anchor_signal_date,
        anchor_mother_date: s.anchor_mother_date,
        anchor_mother_low: s.anchor_mother_low,
      })
      pushToast(`Tracking ${displayCode(g.code)} \u00b7 ${STRATEGIES.find((x) => x.id === s.strategy_id)?.label}`, { tone: 'success' })
      onTracked()
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  const keyOf = suggestionKey
  const visible = (list ?? []).filter((g) => showHidden || !hidden.has(keyOf(g)))
  const visibleCount = visible.length
  useEffect(() => onCount(visibleCount), [visibleCount, onCount])
  const sums = useSignalSummaries((list ?? []).map((g) => g.code), tracked)
  const hiddenCount = (list ?? []).filter((g) => hidden.has(keyOf(g))).length
  const shown = all ? visible : visible.slice(0, SUGGEST_SHOWN)
  return (
    !show ? null : (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          New setups on {codes.length} watchlist tickers you don't track yet
          {visible.length > 0 && (<InfoTip content="Fresh setups on your watchlist tickers that you don't track yet, for every strategy: an order waiting (Armed) or filled within the last 2 bars. Read from cached daily bars only (no history downloads); stale tickers are skipped. The chip is the Signal Summary verdict. Nothing is added until you click Track." />)}
        </span>
        <button
          type="button"
          onClick={() => setTick((t) => t + 1)}
          title="Scan again"
          className="ml-auto cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
        >
          ↻ Rescan
        </button>
      </div>
      {err ? (
        <ErrorNote tone="muted">Suggestions unavailable: {err}</ErrorNote>
      ) : list === null ? (
        <SkeletonBar className="h-24 w-full" />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-5 text-sm text-ink-muted">
          {hiddenCount > 0
            ? `All ${hiddenCount} fresh setups are hidden for today.`
            : 'No fresh setups on your watchlist tickers right now.'}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {shown.map((g) => {
              const long = g.direction === 'LONG'
              const lead = g.strategies.find((s) => s.stage === 'TRIGGERED' && s.entry != null) ?? g.strategies[0]
              return (
                <div
                  key={`${g.code}-${g.signal_date}-${g.direction}`}
                  className={`ui-lift @container/ns relative overflow-hidden rounded-xl border bg-surface ${
                    g.stage === 'TRIGGERED' ? (long ? 'border-up/35' : 'border-down/35') : 'border-warn/40'
                  }`}
                  style={{
                    backgroundImage: `linear-gradient(100deg, color-mix(in srgb, var(${
                      g.stage === 'TRIGGERED' ? (long ? '--color-up' : '--color-down') : '--color-warn'
                    }) 10%, transparent) 0%, transparent 55%)`,
                  }}
                >
                  {/* header: stage · ticker · price · direction | date · verdict · hide */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pt-3">
                    <span
                      className={`rounded-full border px-2 py-px text-[11px] font-semibold ${
                        g.stage === 'TRIGGERED' ? (long ? 'border-up/50 text-up' : 'border-down/50 text-down') : 'border-warn/50 text-warn'
                      }`}
                    >
                      {g.stage === 'TRIGGERED' ? 'Filled' : 'Armed'}
                    </span>
                    <a href={stockHref(g.code, account)} className="text-[15px] font-bold text-ink ticker-link">
                      {displayCode(g.code)}
                    </a>
                    <TickerPrice code={g.code} />
                    <span className={`text-[11px] font-bold ${long ? 'text-up' : 'text-down'}`}>
                      {long ? '\u25b2 Long' : '\u25bc Short'}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5">
                      <span className="text-[11px] tabular-nums text-ink-muted">{g.signal_date}</span>
                      {(() => {
                        const v = setupVerdict(sums?.get(g.code), lead.strategy_id, g.timeframe)
                        return v && <VerdictChip verdict={v.verdict} title={v.why} size="xs" />
                      })()}
                      {hidden.has(keyOf(g)) ? (
                        <span className="text-[10.5px] text-ink-muted">hidden today</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => hide(keyOf(g))}
                          title="Hide for the rest of today"
                          aria-label={`Hide ${displayCode(g.code)} for today`}
                          className="-mr-1 cursor-pointer rounded px-1 text-[13px] leading-none text-ink-muted hover:bg-white/5 hover:text-ink"
                        >
                          ✕
                        </button>
                      )}
                    </span>
                  </div>
                  {/* body: direction + reason + sparkline | entry / stop / target / now */}
                  <div className="grid grid-cols-1 gap-3 px-3.5 pb-3 pt-2.5 @md/ns:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <DirMark kind={g.stage === 'TRIGGERED' ? (long ? 'long' : 'short') : 'armed'} />
                        <div className="min-w-0">
                          <p className={`text-[17px] font-bold leading-tight ${long ? 'text-up' : 'text-down'}`}>{long ? 'Long' : 'Short'}</p>
                          <p className="line-clamp-2 text-[11.5px] leading-snug text-ink-2" title={g.label}>{g.label}</p>
                        </div>
                      </div>
                      {g.stage === 'TRIGGERED' && (
                        <div className="mt-1.5">
                          <Sparkline code={g.code} tf={g.timeframe} long={long} />
                        </div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-col gap-2.5 @md/ns:border-l @md/ns:border-hairline @md/ns:pl-3.5">
                      <div className="grid grid-cols-4 gap-2">
                        {lead.entry != null && <PlanFig label="Entry" value={fmtPx(lead.entry)} />}
                        {lead.stop != null && <PlanFig label="Stop" value={fmtPx(lead.stop)} tone="down" />}
                        {lead.target != null && <PlanFig label="Target" value={fmtPx(lead.target)} tone="up" />}
                        {g.last_close != null && <PlanFig label="Now" value={fmtPx(g.last_close)} />}
                      </div>
                      <div className="mt-auto flex flex-wrap items-center gap-1.5">
                    {g.strategies.map((s) => {
                      const k = `${g.code}|${s.strategy_id}`
                      const meta = STRATEGIES.find((x) => x.id === s.strategy_id)
                      return (
                        <button
                          key={s.strategy_id}
                          type="button"
                          onClick={() => track(g, s)}
                          disabled={busy !== null}
                          title={`Track as ${meta?.label} \u2014 ${s.stage === 'TRIGGERED' ? 'filled' : 'order waiting'}${s.valid ? ' \u00b7 filters pass' : ' \u00b7 a filter missed'}`}
                          className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-ink-muted hover:text-ink disabled:opacity-50"
                        >
                          {busy === k ? '\u2026' : `\uff0b ${meta?.label ?? s.strategy_id}`}
                          {s.valid && <span className="ml-1 text-up">✓</span>}
                        </button>
                      )
                    })}
                    {/* Straight to a paper order on a FILLED setup with a
                        full plan — the levels the suggestion already shows. */}
                    {lead.stage === 'TRIGGERED' && lead.entry != null && lead.stop != null && (
                      <button
                        type="button"
                        disabled={!canWrite}
                        title={canWrite ? 'Open a paper order from this plan' : CANNOT_WRITE_HINT}
                        onClick={() =>
                          openTicket({
                            code: g.code,
                            side: long ? 'BUY' : 'SELL',
                            source: 'suggestion',
                            strategyId: lead.strategy_id,
                            timeframe: g.timeframe,
                            lastPrice: g.last_close,
                            plan: {
                              long,
                              entry: lead.entry as number,
                              stop: lead.stop,
                              target: lead.target ?? null,
                            },
                            // placing the order also tracks this setup on Signals
                            track: {
                              code: g.code,
                              timeframe: g.timeframe,
                              strategy_id: lead.strategy_id,
                              anchor_signal_date: lead.anchor_signal_date,
                              anchor_mother_date: lead.anchor_mother_date,
                              anchor_mother_low: lead.anchor_mother_low,
                            },
                            onPlaced: () => onTracked(),
                          })
                        }
                        className={`ml-auto cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40 ${
                          long ? 'border-up/60 bg-up/10 text-up hover:bg-up/20' : 'border-down/60 bg-down/10 text-down hover:bg-down/20'
                        }`}
                      >
                        {long ? '▲ Buy' : '▼ Sell'} on Paper
                      </button>
                    )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {visible.length > SUGGEST_SHOWN && (
            <ShowMoreButton extra={visible.length - SUGGEST_SHOWN} open={all} onToggle={() => setAll((v) => !v)} noun="setups" />
          )}
        </>
      )}
      {hiddenCount > 0 && (
        <p className="text-[12px] text-ink-muted">
          {hiddenCount} hidden for today ·{' '}
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            className="cursor-pointer underline decoration-edge hover:text-ink"
          >
            {showHidden ? 'hide them again' : 'show them'}
          </button>{' '}
          ·{' '}
          <button type="button" onClick={unhideAll} className="cursor-pointer underline decoration-edge hover:text-ink">
            unhide all
          </button>
        </p>
      )}
    </div>
    )
  )
}

function StageChip({ stage }: { stage: SetupStage }) {
  const s = STAGE[stage]
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-hairline px-2 py-0.5 text-[12px] font-semibold ${s.cls}`}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.dot }} />
      {s.label}
    </span>
  )
}

function ContextChips({ contexts, compact = false }: { contexts: string[]; compact?: boolean }) {
  if (contexts.length === 0) return null
  return (
    <span className={compact ? 'flex gap-1 overflow-x-auto whitespace-nowrap pb-0.5' : 'flex flex-wrap gap-1'}>
      {contexts.map((c) => (
        <span
          key={c}
          className={`shrink-0 rounded border border-edge font-semibold uppercase text-ink-muted ${
            compact ? 'px-1 py-px text-[9.5px]' : 'px-1.5 py-px text-[11px]'
          }`}
        >
          {ctxLabel(c)}
        </span>
      ))}
    </span>
  )
}

/** Bars of history a signal card's plan chart shows. */
const PLAN_BARS = 40
// Must match trade_chances._TRIGGER_EXPIRE_BARS / the funnel's 2-bar window.
const ENTRY_WINDOW = 2
const RETIRE_BARS: Record<string, number> = { DAY: 10, WEEK: 4 }

/** How fresh a trigger is: inside the entry window, late, or about to retire. */
function Freshness({ bars, tf }: { bars: number | null; tf: string }) {
  if (bars == null) return null
  const unit = tf === 'WEEK' ? 'wk' : 'bar'
  const retire = RETIRE_BARS[tf] ?? 10
  const fresh = bars <= ENTRY_WINDOW
  const label = bars === 0 ? 'Fresh \u00b7 latest bar' : `${fresh ? 'Fresh' : 'Late'} \u00b7 ${bars} ${unit}${bars === 1 ? '' : 's'} ago`
  return (
    <span
      title={`EXE ${bars} ${unit}${bars === 1 ? '' : 's'} ago. Entries are cleanest within ${ENTRY_WINDOW}; an untraded signal retires to History after ${retire}.`}
      className={`rounded-full border px-2 py-px text-[11px] font-semibold ${
        fresh ? 'border-up/40 text-up' : 'border-warn/40 text-warn'
      }`}
    >
      {label}
    </span>
  )
}

/** Small price chart with the plan drawn on it: entry, stop and the 2R
 *  target as levels, the EXE bar marked. Same timeframe as the signal; reads
 *  the candles the verify just cached. The window always includes a few bars
 *  before the EXE, so an older signal still shows its setup. The SVG stretches
 *  to the card (preserveAspectRatio none, non-scaling strokes) and the labels
 *  and EXE dot are HTML on top, so nothing distorts. */
function PlanChart({ code, tf, entry, stop, target, exeDate }: {
  code: string
  tf: string
  entry: number
  stop: number
  target: number | null
  exeDate: string
}) {
  const candles = usePolling(
    () => getCandles(code, tf === 'WEEK' ? 900 : 200, tf === 'WEEK' ? 'WEEK' : undefined),
    600_000,
    [code, tf],
  )
  if (candles.data === null && !candles.error) return <SkeletonBar className="h-24 w-full rounded-lg" />
  const all = (candles.data ?? []).filter((c) => c.close != null)
  const exeAll = all.findIndex((b) => b.time.slice(0, 10) === exeDate)
  const from = Math.max(
    0,
    exeAll >= 0 ? Math.min(all.length - PLAN_BARS, exeAll - 12) : all.length - PLAN_BARS,
  )
  const bars = all.slice(from)
  if (bars.length < 5) return null
  const W = 1000
  const H = 100
  const lows = bars.map((b) => b.low ?? (b.close as number))
  const highs = bars.map((b) => b.high ?? (b.close as number))
  const marks = [stop, entry, ...(target != null ? [target] : [])]
  const lo = Math.min(...marks, ...lows)
  const hi = Math.max(...marks, ...highs)
  const span = hi - lo || 1
  const xPct = (i: number) => (i / (bars.length - 1)) * 100
  const yPct = (v: number) => 5 + (1 - (v - lo) / span) * 90
  const line = bars.map((b, i) => `${(xPct(i) * W) / 100},${yPct(b.close as number)}`).join(' ')
  const exeI = exeAll >= 0 ? exeAll - from : -1
  // Top-down (highest price first) so the label nudge below works for a
  // short too, where the target sits under the entry.
  const levels = (
    [
      ['Target', target, '#0ca30c'],
      ['Entry', entry, '#c3c2b7'],
      ['Stop', stop, '#d03b3b'],
    ] as [string, number | null, string][]
  ).sort((a, b) => (b[1] ?? -Infinity) - (a[1] ?? -Infinity))
  // Label tops, nudged apart so close levels (entry near the stop) don't
  // print on top of each other; the lines themselves stay exact.
  const labelTop = new Map<string, number>()
  let prevTop = -Infinity
  for (const [lbl, v] of levels) {
    if (v == null) continue
    const t = Math.max(yPct(v), prevTop + 12)
    labelTop.set(lbl, t)
    prevTop = t
  }
  return (
    <div className="relative h-24 pr-12" role="img" aria-label={`${code} recent price with entry, stop and target`}>
      <div className="relative h-full">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
          {exeI >= 0 && <rect x={(xPct(exeI) * W) / 100 - 6} y={0} width={12} height={H} fill="#ffffff" opacity={0.06} />}
          {levels.map(([lbl, v, c]) =>
            v != null ? (
              <line key={lbl} x1={0} x2={W} y1={yPct(v)} y2={yPct(v)} stroke={c} strokeWidth={1} strokeDasharray="4 3" opacity={0.75} vectorEffect="non-scaling-stroke" />
            ) : null,
          )}
          <polyline points={line} fill="none" stroke="#3987e5" strokeWidth={1.8} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {exeI >= 0 && (
          <span
            title={`EXE ${exeDate}`}
            className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-page bg-[#3987e5]"
            style={{ left: `${xPct(exeI)}%`, top: `${yPct(bars[exeI].close as number)}%` }}
          />
        )}
      </div>
      {levels.map(([lbl, v, c]) =>
        v != null ? (
          <span
            key={lbl}
            className="absolute right-0 -translate-y-1/2 text-[10px] font-medium leading-none"
            style={{ top: `${labelTop.get(lbl) ?? yPct(v)}%`, color: c }}
          >
            {lbl}
          </span>
        ) : null,
      )}
    </div>
  )
}

/** A filled / ready-to-trade signal (a TRIGGERED chance) with the full plan:
 *  a buy, or a sell for a short Bounce. */
/** Everything else the app knows about a card's ticker and setup, gathered
 *  once for all live cards: the end-of-day Indicator Read, the fair value,
 *  and the measured backtest win rate for this strategy on this ticker (and on
 *  every ticker) — so a signal can be judged without opening three pages. */
type CardReadsData = {
  tech: Map<string, TechSignal>
  val: Record<string, Valuation>
  byStock: Map<string, BacktestStatByStock[]>
  byStrategy: Record<string, BacktestStatByStrategy[]> // timeframe -> rows
}

function useCardReads(cards: TradeChance[]): CardReadsData | null {
  const codes = [...new Set(cards.map((c) => c.code))].sort()
  const tfs = [...new Set(cards.map((c) => c.timeframe))].sort()
  const key = `${codes.join(',')}|${tfs.join(',')}`
  const [data, setData] = useState<CardReadsData | null>(null)
  useEffect(() => {
    if (codes.length === 0) return
    let alive = true
    // Each read is optional: one failing leaves its chip off, not the strip.
    const soft = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback)
    void Promise.all([
      soft(getTechSignals(codes), [] as TechSignal[]),
      soft(lookupValuations(codes), {} as Record<string, Valuation>),
      Promise.all(codes.map((c) => soft(getBacktestStatsByStock(c), [] as BacktestStatByStock[]))),
      Promise.all(tfs.map((tf) => soft(getBacktestStatsByStrategy(tf), [] as BacktestStatByStrategy[]))),
    ]).then(([tech, val, stock, strat]) => {
      if (!alive) return
      setData({
        tech: new Map(tech.map((t) => [t.code, t])),
        val,
        byStock: new Map(codes.map((c, i) => [c, stock[i]])),
        byStrategy: Object.fromEntries(tfs.map((tf, i) => [tf, strat[i]])),
      })
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return data
}

const pctOf = (r: number | null | undefined) => (r == null ? '\u2014' : `${Math.round(r * 100)}%`)

/** A labelled read with a verdict colour. `warn` = it argues AGAINST the trade. */
function ReadChip({ label, value, sub, color, warn, title }: {
  label: string
  value: string
  sub?: string
  color?: string
  warn?: boolean
  title?: string
}) {
  return (
    <div
      title={title}
      className={`min-w-0 rounded-lg border px-2 py-1 ${warn ? 'border-warn/50 bg-warn/10' : 'border-hairline bg-page/40'}`}
    >
      <div className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">{label}</div>
      <div className="truncate text-[12px] font-semibold" style={color ? { color } : undefined}>
        {value}
      </div>
      {sub && <div className="truncate text-[10.5px] text-ink-muted">{sub}</div>}
    </div>
  )
}

function CardReads({ chance, long, reads, record }: {
  chance: TradeChance
  long: boolean
  reads: CardReadsData | null
  record: SignalRecordRow | undefined
}) {
  if (!reads) return <SkeletonBar className="mt-2 h-12 w-full" />
  const dir = long ? 1 : -1
  const side = long ? 'LONG' : 'SHORT'
  const t = reads.tech.get(chance.code)
  const v = reads.val[chance.code]
  const mine = (reads.byStock.get(chance.code) ?? []).find(
    (r) => r.strategy_id === chance.strategy_id && r.direction === side && r.timeframe === chance.timeframe,
  )
  const all = (reads.byStrategy[chance.timeframe] ?? []).find(
    (r) => r.strategy_id === chance.strategy_id && r.direction === side,
  )
  // Measured (2026-10-05): a vote against the trade only hurt Bounce-family
  // LONG trades; on Force Strike it made no difference, so it doesn't warn there.
  const voteMatters = long && ['bounce', 'bounce_basic', 'bounce_aggressive'].includes(chance.strategy_id)
  const chartAgainst = voteMatters && t?.available && !t.stale && t.tone !== 0 && t.tone !== dir
  // Fair value only argues against a LONG when the stock is rated overvalued,
  // and against a SHORT when it's undervalued.
  const valAgainst = v?.discount_pct != null && (long ? v.discount_pct >= 10 : v.discount_pct <= -10)
  const tf = chance.timeframe === 'WEEK' ? 'weekly' : 'daily'
  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
      {t?.available ? (
        <ReadChip
          label="Indicator Read"
          value={`${t.tone > 0 ? '\u25b2' : t.tone < 0 ? '\u25bc' : '\u25cf'} ${t.verdict ?? ''}`}
          sub={t.stale ? 'stale read' : `${t.bulls} bull \u00b7 ${t.bears} bear`}
          color={t.stale ? undefined : t.tone > 0 ? BULL : t.tone < 0 ? BEAR : NEUTRAL}
          warn={!!chartAgainst}
          title={
            chartAgainst
              ? `The end-of-day indicator vote is ${t.tone > 0 ? 'bullish' : 'bearish'} \u2014 against this ${long ? 'buy' : 'sell'}. Measured: Bounce longs with a bearish vote averaged less (+0.02R vs +0.11R)`
              : `Six indicator votes on the ${t.as_of ?? 'latest'} daily close`
          }
        />
      ) : (
        <ReadChip label="Indicator Read" value="—" sub="no daily history" />
      )}
      {v ? (
        <ReadChip
          label="Fair Value"
          value={fmtPct(v.discount_pct)}
          sub={`${bucketLabel(v.bucket)}${v.oracle_value != null ? ` · $${v.oracle_value.toFixed(0)}` : ''}`}
          color={bucketColor(v.bucket)}
          warn={valAgainst}
          title={valAgainst ? `Rated ${bucketLabel(v.bucket)} \u2014 against this ${long ? 'buy' : 'sell'}` : 'ValueSource fair value (S&P 500 only)'}
        />
      ) : (
        <ReadChip label="Fair Value" value="—" sub="not in the S&P 500 set" />
      )}
      <ReadChip
        label={`Backtest \u00b7 ${displayCode(chance.code)}`}
        value={mine && mine.trades > 0 ? `${pctOf(mine.win_rate)} win` : '\u2014'}
        sub={
          mine && mine.trades > 0
            ? `${mine.trades} ${tf} trades`
            : all && all.trades > 0
              ? `all stocks ${pctOf(all.win_rate)} \u00b7 ${all.trades}`
              : long
                ? 'not measured yet'
                : 'short side not measured'
        }
        title={
          all && all.trades > 0
            ? `Measured win rate for this strategy on this ticker (${tf}). Across every stock: ${pctOf(all.win_rate)} over ${all.trades} trades${all.avg_r != null ? `, avg ${all.avg_r.toFixed(2)}R` : ''}.`
            : 'Run a backtest of this strategy to measure it'
        }
      />
      <ReadChip
        label="Live Record"
        value={record && record.resolved > 0 ? `${record.wins}W \u00b7 ${record.losses}L` : '\u2014'}
        sub={
          record && record.resolved > 0
            ? `${pctOf(record.win_rate)} \u00b7 ${record.avg_r != null ? fmtR(record.avg_r) : ''} avg`
            : record && record.open > 0
              ? `${record.open} open, none decided`
              : 'no tracked results yet'
        }
        title="This strategy's tracked signals on this page, scored target / stop / timeout (Signal Record)"
      />
    </div>
  )
}

/** "Buy / Sell on Paper" on a live signal card: the shared order ticket,
 *  prefilled from the card's plan (side, limit at entry, risk-sized from the
 *  stop, target), plus the option to move the signal to History as Traded. */
/** The paper order for a signal. The order is linked to the signal (its
 *  source_ref), and the backend's order sync moves the signal to History as
 *  Traded once that order FILLS (journal_service.mark_filled_signals_traded),
 *  so a limit that never fills doesn't count as a trade. */
function PaperOrderButton({ chance, plan }: {
  chance: TradeChance
  plan: CardPlan
}) {
  const canWrite = useCanWrite()
  const [open, setOpen] = useState(false)
  const verb = plan.long ? 'Buy' : 'Sell'
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!canWrite}
        title={canWrite ? `${verb} on the paper account, sized from the stop` : CANNOT_WRITE_HINT}
        className={`cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
          plan.long ? 'border-up/60 bg-up/10 text-up hover:bg-up/20' : 'border-down/60 bg-down/10 text-down hover:bg-down/20'
        }`}
      >
        {verb} on Paper
      </button>
      <OrderTicket
        code={chance.code}
        open={open}
        onClose={() => setOpen(false)}
        side={plan.long ? 'BUY' : 'SELL'}
        plan={{ long: plan.long, entry: plan.entry, stop: plan.stop, target: plan.target, targetR: plan.targetR }}
        lastPrice={chance.state.last_close ?? null}
        source="signal"
        sourceRef={String(chance.id)}
        strategyId={chance.strategy_id}
        timeframe={chance.timeframe}
        footer={
          <p className="text-[12px] leading-snug text-ink-muted">
            Once this order fills, the signal moves to History as <span className="font-semibold text-up">Traded</span>{' '}
            by itself (checked every 10 minutes). An order that never fills doesn&apos;t count.
          </p>
        }
      />
    </>
  )
}

/** Small closing-price line for a card (no axes): the same 200 bars the plan
 *  chart reads, so the read cache serves both from one request. */
function Sparkline({ code, tf, long }: { code: string; tf: string; long: boolean }) {
  const candles = usePolling(
    () => getCandles(code, tf === 'WEEK' ? 900 : 200, tf === 'WEEK' ? 'WEEK' : undefined),
    600_000,
    [code, tf],
  )
  const closes = (candles.data ?? []).map((c) => c.close).filter((v): v is number => v != null).slice(-40)
  if (closes.length < 5) return <div className="h-9" />
  const lo = Math.min(...closes)
  const hi = Math.max(...closes)
  const span = hi - lo || 1
  const pts = closes.map((v, i) => `${(i / (closes.length - 1)) * 100},${4 + (1 - (v - lo) / span) * 28}`)
  const color = long ? 'var(--color-up)' : 'var(--color-down)'
  const id = `spk-${code}-${tf}`.replace(/[^a-zA-Z0-9-]/g, '')
  return (
    <svg viewBox="0 0 100 36" preserveAspectRatio="none" className="h-9 w-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,36 ${pts.join(' ')} 100,36`} fill={`url(#${id})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** A big direction mark: ▲ long / ▼ short, or a target for an armed setup. */
function DirMark({ kind }: { kind: 'long' | 'short' | 'armed' | 'wait' }) {
  if (kind === 'armed')
    return (
      <svg viewBox="0 0 24 24" className="h-8 w-8 shrink-0 text-warn" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3.2" fill="currentColor" />
        <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" strokeLinecap="round" />
      </svg>
    )
  if (kind === 'wait')
    return (
      <svg viewBox="0 0 24 24" className="h-8 w-8 shrink-0 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" strokeLinecap="round" />
      </svg>
    )
  return (
    <svg viewBox="0 0 24 24" className={`h-8 w-8 shrink-0 ${kind === 'long' ? 'text-up' : 'text-down'}`} aria-hidden>
      <path d={kind === 'long' ? 'M12 3 L22 20 H2 Z' : 'M12 21 L2 4 H22 Z'} fill="currentColor" />
    </svg>
  )
}

/** One number of a card's plan row: small label over the value. */
function PlanFig({ label, value, tone, sub }: { label: string; value: string; tone?: 'up' | 'down'; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[10.5px] font-medium uppercase tracking-wider text-ink-muted" title={label}>{label}</p>
      <p className={`mt-0.5 text-[15px] font-bold tabular-nums ${tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'}`}>
        {value}
      </p>
      {sub && <p className="text-[10.5px] tabular-nums text-ink-muted">{sub}</p>}
    </div>
  )
}

function SignalCard({
  chance,
  account,
  reads,
  record,
  verdict,
  onChart,
  onTraded,
  onRemove,
}: {
  chance: TradeChance
  account: Account
  reads: CardReadsData | null
  record: SignalRecordRow | undefined
  verdict: { verdict: SummaryVerdict; why: string } | null
  onChart: () => void
  onTraded: () => void
  onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const live = useLiveQuote(chance.code)
  const p = planOf(chance)
  if (!p) return null
  const dir = p.long ? 1 : -1
  const risk = Math.abs(p.entry - p.stop)
  const rr = p.target != null && risk > 0 ? Math.abs(p.target - p.entry) / risk : null
  const now = live?.last_price ?? chance.state.last_close ?? null
  const fromEntry = now != null ? (dir * (now - p.entry) / p.entry) * 100 : null
  const rNow = now != null && risk > 0 ? (dir * (now - p.entry)) / risk : null
  const reason = chance.state.plan?.label ?? p.footer
  return (
    <div
      className={`@container/sc relative overflow-hidden rounded-xl border ${p.long ? 'border-up/35' : 'border-down/35'} bg-surface`}
      style={{ backgroundImage: `linear-gradient(100deg, color-mix(in srgb, var(${p.long ? '--color-up' : '--color-down'}) 11%, transparent) 0%, transparent 55%)` }}
    >
      {/* NEW = the trigger is the latest bar. It used to key off updated_at,
          which every verify bumps, so months-old signals all read NEW. */}
      {chance.state.bars_since_exe === 0 && <CornerBadge kind="new" title="Triggered on the latest bar" />}
      {/* header: stage · ticker · price · direction | date · verdict · open */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pt-3">
        <StageChip stage={chance.state.stage} />
        <a href={stockHref(chance.code, account)} className="text-[15px] font-bold text-ink ticker-link">
          {displayCode(chance.code)}
        </a>
        <TickerPrice code={chance.code} />
        <span className={`text-[11px] font-bold ${p.long ? 'text-up' : 'text-down'}`}>
          {p.long ? '\u25b2 Long' : '\u25bc Short'}
        </span>
        <span className="text-[11px] text-ink-muted">{chance.timeframe === 'WEEK' ? 'W' : 'D'}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <span className="text-[11px] tabular-nums text-ink-muted">{p.signalDate}</span>
          {verdict && <VerdictChip verdict={verdict.verdict} title={verdict.why} size="xs" />}
          {chance.pinned && (
            <span title="Restored from History: kept on the list; archive it again when you're done" className="rounded-full border border-edge px-1.5 py-px text-[10px] font-semibold text-ink-2">
              Kept
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            title={open ? 'Hide the details' : 'Reads, plan chart and more actions'}
            className="grid h-6 w-6 cursor-pointer place-items-center rounded-full border border-hairline text-ink-2 hover:border-edge hover:text-ink"
          >
            <ExpandIcon open={open} />
          </button>
        </span>
      </div>
      {/* body: direction + reason + sparkline | entry / stop / target / now */}
      <div className="grid grid-cols-1 gap-3 px-3.5 pb-3 pt-2.5 @md/sc:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <DirMark kind={p.long ? 'long' : 'short'} />
            <div className="min-w-0">
              <p className={`text-[17px] font-bold leading-tight ${p.long ? 'text-up' : 'text-down'}`}>{p.long ? 'Long' : 'Short'}</p>
              <p className="line-clamp-2 text-[11.5px] leading-snug text-ink-2" title={reason}>{reason}</p>
            </div>
          </div>
          <div className="mt-1.5">
            <Sparkline code={chance.code} tf={chance.timeframe} long={p.long} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2.5 @md/sc:border-l @md/sc:border-hairline @md/sc:pl-3.5">
          <div className="grid grid-cols-4 gap-2">
            <PlanFig label="Entry" value={fmtPx(p.entry)} />
            <PlanFig label="Stop" value={fmtPx(p.stop)} tone="down" sub={`1R ${fmtPx(risk)}`} />
            <PlanFig
              label={`Target ${p.targetR}R`}
              value={p.target != null ? fmtPx(p.target) : '\u2014'}
              tone="up"
              sub={rr != null ? `${rr.toFixed(1)}R` : undefined}
            />
            <PlanFig
              label="Now"
              value={now != null ? fmtPx(now) : '\u2014'}
              sub={
                fromEntry != null
                  ? `${fromEntry >= 0 ? '+' : ''}${fromEntry.toFixed(1)}%${rNow != null ? ` \u00b7 ${rNow >= 0 ? '+' : ''}${rNow.toFixed(1)}R` : ''}`
                  : undefined
              }
            />
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-1.5">
            <StrategyChip id={chance.strategy_id} />
            {chance.state.hit ? (
              <span
                title={chance.pinned ? 'Already resolved' : 'Already resolved \u2014 the next verify retires it to History'}
                className={`rounded-full border px-2 py-px text-[11px] font-semibold ${
                  chance.state.hit === 'stop' ? 'border-down/50 text-down' : 'border-up/50 text-up'
                }`}
              >
                {chance.state.hit === 'stop' ? 'Stopped Out' : 'Hit Target'}
                {chance.state.hit_date ? ` \u00b7 ${chance.state.hit_date}` : ''}
              </span>
            ) : (
              <Freshness bars={chance.state.bars_since_exe} tf={chance.timeframe} />
            )}
            <span className="ml-auto">
              <PaperOrderButton chance={chance} plan={p} />
            </span>
          </div>
        </div>
      </div>
      <Collapse open={open}>
        <div className="border-t border-hairline px-3.5 pb-3.5 pt-2">
          <ContextChips contexts={p.contexts} />
          <CardReads chance={chance} long={p.long} reads={reads} record={record} />
          <div className="mt-2 rounded-lg border border-hairline bg-page/40 px-1 pt-1">
            <PlanChart code={chance.code} tf={chance.timeframe} entry={p.entry} stop={p.stop} target={p.target} exeDate={p.signalDate} />
          </div>
          <p className="mt-2 text-[12px] text-ink-muted">
            {p.footer} · move stop to breakeven at +1R · exit before earnings.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onChart}
              className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
            >
              📈 Chart
            </button>
            <button
              type="button"
              onClick={onTraded}
              title="I took this trade \u2014 move it to History"
              className="cursor-pointer rounded-lg border border-up/50 px-3 py-1 text-xs font-semibold text-up hover:bg-up/10"
            >
              ✓ Mark as traded
            </button>
            <SignalAlertsButton chance={chance} />
            <button
              type="button"
              onClick={onRemove}
              title="Dismiss \u2014 move to History"
              className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-muted hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

/** A tracked setup that hasn't triggered (armed / watching / failed / expired):
 *  the same card shape as a live signal, with the level it waits on, the price
 *  now and what it still needs. */
function TrackedCard({
  chance,
  account,
  onChart,
  onTraded,
  onRemove,
}: {
  chance: TradeChance
  account: Account
  onChart: () => void
  onTraded: () => void
  onRemove: () => void
}) {
  const live = useLiveQuote(chance.code)
  const st = chance.state
  const pl = st.plan
  const long = pl ? pl.direction === 'LONG' : true
  const now = live?.last_price ?? st.last_close ?? null
  const stop = pl?.stop ?? st.strike_low ?? null
  const entry = pl?.planned_entry ?? null
  const date = pl?.signal_date ?? st.strike_date ?? st.mother_date ?? st.as_of
  const armed = st.stage === 'ARMED'
  const tone = armed ? 'border-warn/40' : st.stage === 'FAILED' ? 'border-down/30' : 'border-hairline'
  const btn = 'cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink'
  return (
    <div
      className={`@container/tc relative overflow-hidden rounded-xl border ${tone} bg-surface`}
      style={armed ? { backgroundImage: 'linear-gradient(100deg, color-mix(in srgb, var(--color-warn) 9%, transparent) 0%, transparent 55%)' } : undefined}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pt-3">
        <StageChip stage={st.stage} />
        <a href={stockHref(chance.code, account)} className="text-[15px] font-bold text-ink ticker-link">
          {displayCode(chance.code)}
        </a>
        <TickerPrice code={chance.code} />
        {pl && <span className={`text-[11px] font-bold ${long ? 'text-up' : 'text-down'}`}>{long ? '\u25b2 Long' : '\u25bc Short'}</span>}
        <span className="text-[11px] text-ink-muted">{chance.timeframe === 'WEEK' ? 'W' : 'D'}</span>
        <span className="ml-auto flex items-center gap-1">
          {date && <span className="mr-1 text-[11px] tabular-nums text-ink-muted">{date}</span>}
          <button type="button" onClick={onChart} title="Chart" className={btn}>📈</button>
          <SignalAlertsButton chance={chance} compact />
          {armed && (
            <button type="button" onClick={onTraded} title="I placed / took this trade \u2014 move to History" className={`${btn} hover:text-up`}>✓</button>
          )}
          <button type="button" onClick={onRemove} title="Remove \u2014 move to History" className={`${btn} text-ink-muted hover:text-down`}>✕</button>
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 px-3.5 pb-3 pt-2.5 @md/tc:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-2">
          <DirMark kind={armed ? 'armed' : 'wait'} />
          <div className="min-w-0">
            <p className={`text-[17px] font-bold leading-tight ${armed ? (long ? 'text-up' : 'text-down') : 'text-ink-2'}`}>
              {pl ? (long ? 'Long' : 'Short') : STAGE[st.stage].label}
            </p>
            <StrategyChip id={chance.strategy_id} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2 @md/tc:border-l @md/tc:border-hairline @md/tc:pl-3.5">
          <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
            {entry != null && <PlanFig label={long ? 'Buy-Stop' : 'Sell-Stop'} value={fmtPx(entry)} />}
            {stop != null && <PlanFig label={pl ? 'Stop' : 'Strike Low'} value={fmtPx(stop)} tone="down" />}
            {!pl && st.mother_low != null && st.mother_high != null && (
              <PlanFig label="Coil" value={`${fmtPx(st.mother_low)}\u2013${fmtPx(st.mother_high)}`} />
            )}
            {now != null && <PlanFig label="Now" value={fmtPx(now)} />}
          </div>
          <p className="line-clamp-3 text-[12px] leading-snug text-ink-2" title={st.note}>
            {st.note}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <ContextChips contexts={st.contexts} compact />
            <span className="ml-auto text-[10.5px] text-ink-muted">Checked {chance.last_checked ?? '\u2014'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

/** One row of the History table (archived: traded / removed / failed /
 *  expired, or retired by a verify: stopped / target). */
function HistoryRow({
  chance,
  account,
  onChart,
  onRestore,
  onPurge,
  card = false,
}: {
  chance: TradeChance
  account: Account
  onChart: () => void
  onRestore: () => void
  onPurge: () => void
  card?: boolean // phone: a compact card instead of a table row
}) {
  const o = OUTCOME[chance.outcome ?? ''] ?? { label: chance.outcome ?? '—', cls: 'border-edge text-ink-muted' }
  const actions = (
    <>
      <button
        type="button"
        onClick={onChart}
        title="Chart"
        className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
      >
        📈
      </button>
      <button
        type="button"
        onClick={onRestore}
        title="Restore to active tracking"
        className="ml-1 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
      >
        ↩{card ? '' : ' Restore'}
      </button>
      <button
        type="button"
        onClick={onPurge}
        title="Delete permanently"
        className="ml-1 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down"
      >
        🗑
      </button>
    </>
  )
  if (card)
    return (
      <li className="space-y-1 py-2.5">
        <div className="flex items-center gap-1.5">
          <a href={stockHref(chance.code, account)} className="text-[14px] font-semibold ticker-link">
            {displayCode(chance.code)}
          </a>
          <TickerPrice code={chance.code} />
          <span className="text-[11px] text-ink-muted">{chance.timeframe === 'WEEK' ? 'W' : 'D'}</span>
          <StrategyChip id={chance.strategy_id} />
          <span className="ml-auto flex shrink-0 items-center">{actions}</span>
        </div>
        <div className="flex items-center gap-2">
          <OutcomeChip chance={chance} o={o} />
          <span className="text-[10px] text-ink-muted">Archived {(chance.updated_at ?? '').slice(0, 10) || '—'}</span>
        </div>
        <ContextChips contexts={chance.state.contexts} compact />
        <p className="line-clamp-2 text-[11px] leading-snug text-ink-muted">{chance.note || chance.state.note}</p>
      </li>
    )
  return (
    <tr className="border-t border-hairline align-top">
      <td className="px-2 py-2">
        <OutcomeChip chance={chance} o={o} />
      </td>
      <td className="px-2 py-2">
        {/* always two lines: ticker + price, then timeframe + strategy */}
        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
          <a href={stockHref(chance.code, account)} className="font-medium ticker-link">
            {displayCode(chance.code)}
          </a>
          <TickerPrice code={chance.code} />
        </div>
        <div className="mt-1 flex items-center gap-1.5">
          <span className="w-3 text-[11px] text-ink-muted" title={chance.timeframe === 'WEEK' ? 'Weekly' : 'Daily'}>
            {chance.timeframe === 'WEEK' ? 'W' : 'D'}
          </span>
          <StrategyChip id={chance.strategy_id} />
        </div>
      </td>
      <td className="px-2 py-2"><ContextChips contexts={chance.state.contexts} /></td>
      <td className="min-w-56 max-w-80 px-2 py-2 text-xs leading-snug text-ink-muted">
        {chance.note || chance.state.note}
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-[12px] text-ink-muted">{(chance.updated_at ?? '').slice(0, 10) || '—'}</td>
      <td className="whitespace-nowrap px-2 py-2 text-right">{actions}</td>
    </tr>
  )
}

function AddForm({ onAdded }: { onAdded: () => void }) {
  const [code, setCode] = useState('')
  const [tf, setTf] = useState<'DAY' | 'WEEK'>('DAY')
  const [strategy, setStrategy] = useState<TrackableStrategy>('bullish_force_strike')
  const { isOn } = useStrategyToggles() // a switched-off Bounce variant can't be tracked
  const [busy, setBusy] = useState(false)
  const canWrite = useCanWrite()
  // A refusal is usually not an error: "no live setup" / "already tracked"
  // read as a calm note; only a real failure (network, server) is red.
  const [err, setErr] = useState<{ text: string; kind: 'note' | 'error' } | null>(null)
  const [recents, record] = useRecentValues('signals-add-ticker')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = code.trim().toUpperCase()
    if (!raw) return
    const full = withMarket(raw)
    setBusy(true)
    setErr(null)
    try {
      await addTradeChance({ code: full, timeframe: tf, strategy_id: strategy })
      record(full)
      setCode('')
      onAdded()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const status = Number(msg.match(/^(\d{3}):/)?.[1] ?? 0)
      // plain words: no HTTP code, no detector jargon
      const detail = msg
        .replace(/^\d{3}:\s*/, '')
        .replace(/\bbullish EXE\b/g, 'bullish confirmation bar')
        .replace(/\bbearish EXE\b/g, 'bearish confirmation bar')
        .replace(/\bEXE\b/g, 'confirmation bar')
      const name = STRATEGIES.find((x) => x.id === strategy)?.label ?? 'this strategy'
      const where = `${displayCode(full)} (${tf === 'WEEK' ? 'Weekly' : 'Daily'})`
      if (status === 422) {
        setErr({
          kind: 'note',
          text: `No live ${name} setup on ${where} right now, so there's nothing to track. ${detail} Try the other timeframe or another strategy.`,
        })
      } else if (status === 409) {
        setErr({ kind: 'note', text: detail })
      } else {
        setErr({ kind: 'error', text: `Couldn't add ${where}: ${detail}` })
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <RecentInput
        recents={recents}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="Add ticker… e.g. LUNR"
        // Phones: ticker + Track on the first line, the two pickers below.
        className="order-1 min-w-0 flex-1 rounded-lg border border-hairline bg-page px-2 py-1 text-sm placeholder:text-ink-muted md:order-none md:w-48 md:flex-none"
      />
      <span className="order-3 flex basis-full gap-2 md:order-none md:basis-auto">
      <SearchableSelect
        value={strategy}
        onChange={(v) => setStrategy(v as TrackableStrategy)}
        searchable={false}
        options={STRATEGIES.filter((x) => isOn(x.id)).map((x) => ({ value: x.id, label: x.label }))}
        buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
      />
      <SearchableSelect
        value={tf}
        onChange={(v) => setTf(v as 'DAY' | 'WEEK')}
        searchable={false}
        options={[
          { value: 'DAY', label: 'Daily' },
          { value: 'WEEK', label: 'Weekly' },
        ]}
        buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
      />
      </span>
      <button
        type="submit"
        disabled={busy || !code.trim() || !canWrite}
        title={canWrite ? undefined : CANNOT_WRITE_HINT}
        className="order-2 cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:order-none"
      >
        {busy ? 'Adding…' : '＋ Track'}
      </button>
      {err && (
        <p
          role="status"
          className={`order-4 basis-full rounded-lg border px-3 py-1.5 text-[12.5px] leading-snug md:order-none ${
            err.kind === 'error' ? 'border-down/40 bg-down/5 text-down' : 'border-warn/30 bg-warn/5 text-ink-2'
          }`}
        >
          {err.kind === 'note' && <span className="mr-1.5 text-warn">ⓘ</span>}
          {err.text}
        </p>
      )}
    </form>
  )
}

export function SignalsPage({ account, focusCode, focusSetup }: { account: Account; focusCode?: string; focusSetup?: string }) {
  // `chances` holds BOTH active and archived rows (include_dismissed); the page
  // splits them into Live / Tracked / History below.
  const [chances, setChances] = useState<TradeChance[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [record, setRecord] = useState<SignalRecord | null>(null)
  const [liveOpen, setLiveOpen] = usePersistentState('signals.live.open', true)
  const [setupTab, setSetupTab] = usePersistentState<'tracking' | 'new'>('signals.setups.tab', 'tracking')
  const [newCount, setNewCount] = useState(0)
  const [chart, setChart] = useState<ChartTarget | null>(null)
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  /** Shared gate for the card actions, whose buttons are several components
   *  down — one guard here beats threading a prop through each of them. */
  const blocked = () => {
    if (canWrite) return false
    pushToast(CANNOT_WRITE_HINT, { tone: 'error' })
    return true
  }

  const verify = async () => {
    setVerifying(true)
    setError(null)
    try {
      setChances(await verifyTradeChances())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setVerifying(false)
    }
  }

  const load = async () => {
    try {
      const list = await getTradeChances(true)
      setChances(list)
      // Auto-verify once a day: an ACTIVE row, or an archived filled signal
      // still being followed to its result, that wasn't checked today.
      const followed = (c: TradeChance) =>
        !c.dismissed || (c.result == null && c.state.stage === 'TRIGGERED' && c.outcome !== 'failed')
      if (list.some((c) => followed(c) && c.last_checked !== today())) void verify()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setChances([])
    }
  }

  // The record follows the rows: refetch whenever they change (load, verify,
  // archive / restore).
  useEffect(() => {
    if (chances === null) return
    let alive = true
    getSignalRecord()
      .then((r) => alive && setRecord(r))
      .catch(() => alive && setRecord({ all: [], traded: [], horizon: {} }))
    return () => {
      alive = false
    }
  }, [chances])

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const patchLocal = (id: number, patch: Partial<TradeChance>) =>
    setChances((cur) => (cur ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)))

  const archive = async (id: number, outcome: 'removed' | 'traded') => {
    if (blocked()) return
    patchLocal(id, { dismissed: true, outcome }) // optimistic → drops into History
    await archiveTradeChance(id, outcome).catch(() => load())
  }
  const restore = async (id: number) => {
    if (blocked()) return
    patchLocal(id, { dismissed: false, outcome: null })
    await restoreTradeChance(id).catch(() => load())
  }
  const purge = async (id: number) => {
    if (blocked()) return
    const ok = await confirm({
      title: 'Delete this setup permanently?',
      message: 'It will be removed from History for good. This cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    setChances((cur) => (cur ?? []).filter((c) => c.id !== id))
    await deleteTradeChance(id).catch(() => load())
  }

  const active = useMemo(() => (chances ?? []).filter((c) => !c.dismissed), [chances])
  const history = useMemo(
    () =>
      (chances ?? [])
        .filter((c) => c.dismissed)
        .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? '')),
    [chances],
  )
  // Freshest first: a signal on the latest bar is the one to act on.
  const live = useMemo(
    () =>
      active
        .filter((c) => c.state.stage === 'TRIGGERED')
        .sort((a, b) => (a.state.bars_since_exe ?? 99) - (b.state.bars_since_exe ?? 99) || b.id - a.id),
    [active],
  )
  const tracked = useMemo(() => active.filter((c) => c.state.stage !== 'TRIGGERED'), [active])
  const trackedSort = useSortBy(tracked, {
    stage: (c) => c.state.stage,
    ticker: (c) => displayCode(c.code),
    context: (c) => `${c.strategy_id} ${c.timeframe}`,
    checked: (c) => c.last_checked,
  })
  const historySort = useSortBy(history, {
    outcome: (c) => c.result ?? c.outcome,
    ticker: (c) => displayCode(c.code),
    context: (c) => `${c.strategy_id} ${c.timeframe}`,
    archived: (c) => c.updated_at,
  })
  const trackedPg = usePager(trackedSort.sorted, 'signals.tracked')
  const historyPg = usePager(historySort.sorted, 'signals.history')
  const loading = chances === null
  const reads = useCardReads(live)
  // Each live card's Signal Summary verdict (refetched when the rows change).
  const liveSums = useSignalSummaries(
    live.map((c) => c.code),
    chances,
  )

  const chartFor = (c: TradeChance) =>
    setChart(
      c.state.plan || c.strategy_id !== 'bullish_force_strike'
        ? {
            code: c.code,
            bounce: c.state.bounce ?? undefined,
            bfb: c.state.bfb ?? undefined,
            timeframe: c.timeframe as Timeframe,
          }
        : {
            code: c.code,
            match: c.state.match ?? undefined,
            setup: c.state,
            timeframe: c.timeframe as Timeframe,
          },
    )

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold"><PageIcon name="signals" size="sm" />Signals</h2>
          <Hint>
            Track Force Strike, Bounce and Breakout From Base setups to maturity — a completed,
            filled setup becomes a clear buy (or sell) signal. Traded, removed, stopped and expired
            setups move to History.
          </Hint>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {/* any ticker's live setups, tracked here or not: opens the Focus panel */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const v = new FormData(e.currentTarget).get('t')?.toString().trim().toUpperCase()
            if (v) window.location.hash = `#/signals/${encodeURIComponent(withMarket(v))}`
          }}
          className="flex items-center gap-1 rounded-lg border border-edge bg-page px-2 py-1"
        >
          <span aria-hidden className="text-[12px] text-ink-muted">⌕</span>
          <input
            name="t"
            key={focusCode ?? ''}
            defaultValue={focusCode ? displayCode(focusCode) : ''}
            placeholder="Check a ticker…"
            aria-label="Check a ticker's signals"
            autoCapitalize="characters"
            className="w-32 bg-transparent text-[12.5px] uppercase text-ink placeholder:normal-case placeholder:text-ink-muted focus:outline-none"
          />
          <button type="submit" className="cursor-pointer rounded px-1.5 text-[12px] font-semibold text-brand hover:underline">
            Go
          </button>
        </form>
        <button
          type="button"
          onClick={verify}
          disabled={verifying || active.length === 0}
          className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {verifying ? 'Verifying…' : 'Verify Now'}
        </button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {focusCode && (
        <FocusPanel
          code={focusCode}
          setup={focusSetup}
          rows={(chances ?? []).filter((c) => c.code === focusCode)}
          onChart={chartFor}
        />
      )}

      {/* Setups — first: this is where you act. One list, two tabs: the live
          signals you track, and new setups found on your watchlists. Each
          carries its Signal Summary verdict. */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="flex items-center text-xs font-semibold uppercase tracking-wider text-ink-muted">
            <SectionToggle open={liveOpen} onToggle={() => setLiveOpen((v) => !v)}>
              Setups
            </SectionToggle>
          </h3>
          {liveOpen && (
            <div role="tablist" className="flex rounded-lg border border-edge p-0.5 text-[12px] font-semibold">
              {([
                ['tracking', 'Tracking', live.length],
                ['new', 'New', newCount],
              ] as const).map(([id, label, n]) => (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={setupTab === id}
                  onClick={() => setSetupTab(id)}
                  className={`cursor-pointer rounded-md px-3 py-1 transition ${
                    setupTab === id ? 'bg-brand text-on-brand' : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {label}
                  {n > 0 && <span className={setupTab === id ? 'ml-1 opacity-70' : 'ml-1 text-ink-muted'}>({n})</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        {!liveOpen || setupTab !== 'tracking' ? null : loading ? (
          <SkeletonBar className="h-28 w-full" />
        ) : live.length === 0 ? (
          <p className="rounded-xl border border-hairline bg-surface px-4 py-6 text-sm text-ink-muted">
            No live tracked signals right now. Tracked setups appear here automatically the day they
            trigger{newCount > 0 ? ` — ${newCount} new setup${newCount === 1 ? '' : 's'} on your watchlists under New` : ''}.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {live.map((c) => (
              <SignalCard
                key={c.id}
                chance={c}
                account={account}
                reads={reads}
                record={record?.all.find((r) => r.strategy_id === c.strategy_id)}
                verdict={setupVerdict(liveSums?.get(c.code), c.strategy_id, c.timeframe, c.id)}
                onChart={() => chartFor(c)}
                onTraded={() => archive(c.id, 'traded')}
                onRemove={() => archive(c.id, 'removed')}
              />
            ))}
          </div>
        )}
        <SuggestedSetups
          account={account}
          tracked={active.map((c) => `${c.code}|${c.strategy_id}`).join(',')}
          onTracked={() => void load()}
          show={liveOpen && setupTab === 'new'}
          onCount={setNewCount}
        />
      </section>

      <SignalRecordPanel record={record} />

      <ReadEvidencePanel />


      {/* Tracked setups */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Tracked setups{tracked.length > 0 && <span className="ml-1 text-ink-muted">({tracked.length})</span>}
          </h3>
          <AddForm onAdded={load} />
        </div>
        <div className="rounded-xl border border-hairline bg-surface p-4">
          {loading ? (
            <SkeletonBar className="h-40 w-full" />
          ) : tracked.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-muted">
              Nothing tracked yet. Add a ticker above (pick the strategy), or hit “＋ Track” on
              a Force Strike or Bounce result on the Strategies page.
            </p>
          ) : (
            <>
            <div ref={trackedPg.top} />
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {trackedPg.rows.map((c) => (
                <TrackedCard
                  key={c.id}
                  chance={c}
                  account={account}
                  onChart={() => chartFor(c)}
                  onTraded={() => archive(c.id, 'traded')}
                  onRemove={() => archive(c.id, 'removed')}
                />
              ))}
            </div>
            <Pager p={trackedPg} className="mt-3 border-t border-hairline pt-3" />
            </>
          )}
        </div>
      </section>

      {/* History — archived setups (traded / removed / failed / expired) */}
      {history.length > 0 && (
        <section className="space-y-3">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="group flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted hover:text-ink-2"
          >
            History<span className="text-ink-muted">({history.length})</span>
            <ExpandIcon open={showHistory} size="sm" className="ml-auto" />
          </button>
          <Collapse open={showHistory}>
            <div ref={historyPg.top} className="rounded-xl border border-hairline bg-surface px-3 py-1 md:p-4">
              <ul className="divide-y divide-hairline md:hidden">
                {historyPg.rows.map((c) => (
                  <HistoryRow
                    key={c.id}
                    card
                    chance={c}
                    account={account}
                    onChart={() => chartFor(c)}
                    onRestore={() => restore(c.id)}
                    onPurge={() => purge(c.id)}
                  />
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="text-xs text-ink-muted">
                    <tr className="text-left">
                      <SortTh label="Outcome" k="outcome" sort={historySort} className="px-2 py-1.5 font-medium" />
                      <SortTh label="Ticker" k="ticker" sort={historySort} className="px-2 py-1.5 font-medium" />
                      <SortTh label="Context" k="context" sort={historySort} className="hidden px-2 py-1.5 font-medium md:table-cell" />
                      <th className="hidden px-2 py-1.5 font-medium md:table-cell">Note</th>
                      <SortTh label="Archived" k="archived" sort={historySort} className="hidden px-2 py-1.5 font-medium md:table-cell" />
                      <th className="px-2 py-1.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyPg.rows.map((c) => (
                      <HistoryRow
                        key={c.id}
                        chance={c}
                        account={account}
                        onChart={() => chartFor(c)}
                        onRestore={() => restore(c.id)}
                        onPurge={() => purge(c.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager p={historyPg} className="my-2 border-t border-hairline pt-3" />
            </div>
</Collapse>
        </section>
      )}

      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

/** Plain-words status of one tracked signal for the Focus list. */
function focusStatus(c: TradeChance): { label: string; hint: string; cls: string } {
  if (c.dismissed) {
    const o = c.outcome ?? c.result ?? 'closed'
    const H: Record<string, [string, string]> = {
      traded: ['Traded', 'you placed an order on it'],
      target: ['Target Hit', 'price reached the target'],
      stop: ['Stopped Out', 'price hit the stop'],
      stopped: ['Stopped Out', 'price hit the stop'],
      timeout: ['Timed Out', 'closed after the bar limit'],
      failed: ['Failed', 'the setup broke before filling'],
      expired: ['Expired', 'never filled in time'],
      removed: ['Removed', 'you took it off the list'],
    }
    const [label, hint] = H[o] ?? ['Closed', 'no longer followed']
    return { label, hint, cls: 'text-ink-muted' }
  }
  const s = c.state
  switch (s.stage) {
    case 'TRIGGERED':
      return s.stopped_out
        ? { label: 'Filled', hint: 'entry hit, price already touched the stop', cls: 'text-down' }
        : { label: 'Filled', hint: 'entry hit, following it to the stop or target', cls: 'text-up' }
    case 'ARMED':
      return { label: 'Armed', hint: 'setup ready, waiting for price to reach the entry', cls: 'text-warn' }
    case 'WATCHING':
      return { label: 'Watching', hint: 'setup still forming', cls: 'text-ink-2' }
    case 'FAILED':
      return { label: 'Failed', hint: 'the setup broke', cls: 'text-down' }
    case 'EXPIRED':
      return { label: 'Expired', hint: 'never filled in time', cls: 'text-ink-muted' }
    default:
      return { label: 'No Setup', hint: 'nothing live right now', cls: 'text-ink-muted' }
  }
}

/** '#/signals/{code}': one ticker on top of the page — its Signal Summary (the
 *  same card as the stock page: verdict, setup rules, Verify on Chart, Buy /
 *  Track) and every row this page holds for it, each one chart away. */
function FocusPanel({ code, setup, rows, onChart }: { code: string; setup?: string; rows: TradeChance[]; onChart: (c: TradeChance) => void }) {
  const res = useSignalSummary(code)
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [code, setup])
  return (
    <section ref={box} className="ui-rise space-y-3 rounded-2xl border border-brand/40 bg-brand/5 p-3 md:p-4" style={{ scrollMarginTop: '5rem' }}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Focus</h3>
        <a href={`#/stock/${encodeURIComponent(code)}/paper`} className="text-sm font-bold text-ink ticker-link">
          {displayCode(code)}
        </a>
        <TickerPrice code={code} />
        <span className="text-[12px] text-ink-muted">
          {rows.length > 0 ? `${rows.length} row${rows.length === 1 ? '' : 's'} on this page` : 'not tracked here yet'}
        </span>
        <a href="#/signals" className="ml-auto rounded-md border border-edge px-2 py-0.5 text-[12px] text-ink-2 hover:text-ink" aria-label="Close the focus panel">
          ✕ Close
        </a>
      </div>
      <SignalSummaryCard code={code} res={res} focusSetup={setup} />
      {rows.length > 0 && (
        <div className="rounded-xl border border-hairline bg-surface">
          <div className="flex flex-wrap items-baseline gap-x-2 border-b border-hairline/60 px-3 py-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Tracked Signals</h4>
            <span className="text-[11.5px] text-ink-muted">
              Signals this page saved for {displayCode(code)}: live ones first, then History
            </span>
          </div>
          <ul className="divide-y divide-hairline/60">
            {[...rows]
              .sort((a, b) => Number(a.dismissed) - Number(b.dismissed) || (b.created_at ?? '').localeCompare(a.created_at ?? ''))
              .map((c) => {
                const meta = STRATEGIES.find((x) => x.id === c.strategy_id)
                const st = focusStatus(c)
                const date = planOf(c)?.signalDate
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-[12.5px]">
                    <div className="min-w-0 grow basis-[15rem]">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span
                          className={`w-[4.25rem] shrink-0 rounded-full border py-px text-center text-[10px] font-bold uppercase tracking-wide ${
                            c.dismissed ? 'border-edge text-ink-muted' : 'border-brand/50 bg-brand/10 text-brand'
                          }`}
                        >
                          {c.dismissed ? 'History' : 'Active'}
                        </span>
                        <span className="font-semibold text-ink">{meta?.label ?? strategyLabel(c.strategy_id)}</span>
                        <span className="text-ink-muted">{c.timeframe === 'WEEK' ? 'Weekly' : 'Daily'}</span>
                        {date && <span className="whitespace-nowrap text-[11.5px] text-ink-muted">· signal {date}</span>}
                      </div>
                      <div className={`mt-0.5 text-[12px] ${st.cls}`}>
                        <b className="font-semibold">{st.label}</b>
                        <span className="text-ink-2">: {st.hint}</span>
                      </div>
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                    <ResultChip c={c} />
                    <button
                      type="button"
                      onClick={() => onChart(c)}
                      className="cursor-pointer rounded-md border border-edge px-2 py-0.5 text-[12px] font-semibold text-ink-2 hover:border-ink-muted hover:text-ink"
                    >
                      📈 Chart
                    </button>
                    </div>
                  </li>
                )
              })}
          </ul>
        </div>
      )}
    </section>
  )
}
