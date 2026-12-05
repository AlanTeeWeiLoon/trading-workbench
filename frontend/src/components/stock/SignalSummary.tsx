import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSheetGestures } from '../../hooks/useSheetGestures'
import { addTradeChance, getSetupMatch, getSignalSummary } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useScrollLock } from '../../hooks/useScrollLock'
import { displayCode } from '../../lib/format'
import { useIsCompact } from '../../lib/viewport'
import { openTicket } from '../../lib/orderTicket'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { SignalSummary, SummaryEdge, SummaryRead, SummarySetup, SummaryVerdict } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { ExpandIcon } from '../ui/Disclosure'
import { ShowMoreButton } from '../ui/ShowMore'
import { StrategyChartModal, type ChartTarget } from '../strategies/ForceStrike'
import { setupRules, type SetupMatch } from '../../lib/setupRules'
import { GoLink } from '../ui/GoLink'

/* Signal Summary: the one place to read a ticker before trading it. It answers,
 * in order: is there a trade (a live strategy setup), does it have an edge (the
 * measured backtest + live record), and is anything against it (blockers).
 * Supporting reads (indicator vote, channel calls, fair value) sit below, each
 * marked Proven Source or Unproven; only measured evidence moves the verdict.
 * The verdict is decided server-side (services/signal_summary.py). */

const VERDICT: Record<SummaryVerdict, { label: string; cls: string; text: string; ring: string; dot: string; panel: string; icon: string; hint: string }> = {
  READY: {
    label: 'Ready',
    cls: 'bg-up/15 text-up',
    text: 'text-up',
    ring: 'border-up/40',
    dot: 'bg-up',
    panel: 'border-up/35 bg-up/[0.06]',
    icon: 'M5 13l4 4L19 7',
    hint: 'A fresh fill inside the entry window, a proven edge, and nothing against it.',
  },
  WAIT: {
    label: 'Wait',
    cls: 'bg-[#3987e5]/15 text-[#3987e5]',
    text: 'text-[#3987e5]',
    ring: 'border-[#3987e5]/40',
    dot: 'bg-[#3987e5]',
    panel: 'border-[#3987e5]/35 bg-[#3987e5]/[0.06]',
    icon: 'M12 7v5l3 2M12 3a9 9 0 1 0 .01 0',
    hint: 'A setup is armed or forming. Enter only if it triggers.',
  },
  CAUTION: {
    label: 'Caution',
    cls: 'bg-warn/15 text-warn',
    text: 'text-warn',
    ring: 'border-warn/40',
    dot: 'bg-warn',
    panel: 'border-warn/35 bg-warn/[0.06]',
    icon: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    hint: 'There is a setup, but something argues against taking it (listed below).',
  },
  NO_SETUP: {
    label: 'No Setup',
    cls: 'bg-ink-muted/15 text-ink-muted',
    text: 'text-ink-muted',
    ring: 'border-hairline',
    dot: 'bg-ink-muted/60',
    panel: 'border-hairline bg-page/40',
    icon: 'M6 12h12',
    hint: 'None of the strategies has a live setup on this ticker.',
  },
}

/** A compact verdict pill for list rows (Signals, Dashboard, Watchlist).
 *  The tooltip says why: the headline, or the setup's own blockers. */
export function VerdictChip({ verdict, title, size = 'sm' }: { verdict: SummaryVerdict; title?: string; size?: 'xs' | 'sm' }) {
  const v = VERDICT[verdict]
  return (
    <span
      title={title ?? v.hint}
      className={`inline-flex shrink-0 items-center rounded-full font-bold tracking-wide ${v.cls} ${
        size === 'xs' ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      {v.label}
    </span>
  )
}

/** The verdict of one specific setup inside a ticker's summary - a tracked
 *  row by its id, otherwise by strategy + timeframe. */
export function setupVerdict(
  sum: SignalSummary | undefined,
  strategyId: string,
  timeframe: string,
  chanceId?: number,
): { verdict: SummaryVerdict; why: string } | null {
  if (!sum) return null
  const all = [sum.setup, ...sum.others].filter((x): x is SummarySetup => !!x)
  const s =
    (chanceId != null && all.find((x) => x.chance_id === chanceId)) ||
    all.find((x) => x.strategy_id === strategyId && x.timeframe === timeframe)
  if (!s || !s.verdict) return null
  const why = s === sum.setup ? sum.headline : s.blockers[0] ?? VERDICT[s.verdict].hint
  return { verdict: s.verdict, why }
}

const EDGE: Record<SummaryEdge['status'], { label: string; cls: string }> = {
  proven: { label: 'Proven Edge', cls: 'border-up/50 text-up' },
  weak: { label: 'Weak Edge', cls: 'border-warn/50 text-warn' },
  unproven: { label: 'Unproven', cls: 'border-edge text-ink-muted' },
  negative: { label: 'Negative Edge', cls: 'border-down/50 text-down' },
}

const STAGE: Record<string, string> = {
  TRIGGERED: 'Filled',
  ARMED: 'Armed',
  WATCHING: 'Forming',
}

const HOW =
  'Ready = a fresh fill (within 2 bars) with a proven backtest edge and no blocker. Wait = armed or forming. ' +
  'Caution = a blocker: earnings within 10 days, an edge under 100 measured trades or losing, a missed strategy ' +
  'filter, a fill past the entry window, or stale data. Reads marked Unproven (fair value, channels without a track record) ' +
  'are shown for context and never change the verdict.'

const px = (v: number | null) => (v == null ? '—' : v >= 1000 ? v.toFixed(1) : v.toFixed(2))
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const r = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}R`)
const tfWord = (tf: string) => (tf === 'WEEK' ? 'Weekly' : 'Daily')

function Stat({ label, main, sub, title }: { label: string; main: string; sub: string; title?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-hairline bg-page/60 px-2 py-1.5" title={title}>
      <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="truncate text-[13px] font-semibold tabular-nums text-ink @md/sum:text-[14px]">{main}</p>
      <p className="truncate text-[11px] tabular-nums text-ink-muted">{sub}</p>
    </div>
  )
}

function EdgeRow({ e, code }: { e: SummaryEdge; code: string }) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      <Stat
        label="All Stocks"
        main={e.all_trades ? `${pct(e.all_win_rate)} · ${r(e.all_avg_r)}` : '—'}
        sub={e.all_trades ? `${e.all_trades.toLocaleString()} trades` : 'not measured yet'}
        title="Measured win rate and average R per trade for this strategy, direction and timeframe, across every backtested stock"
      />
      <Stat
        label={`On ${displayCode(code)}`}
        main={e.code_trades ? `${pct(e.code_win_rate)} · ${r(e.code_avg_r)}` : '—'}
        sub={e.code_trades ? `${e.code_trades} trades` : 'not backtested'}
        title="Measured win rate and average R per trade for this setup on this ticker alone"
      />
      <Stat
        label="Live Record"
        main={e.live_resolved ? `${e.live_wins}W · ${e.live_resolved - e.live_wins}L` : '—'}
        sub={e.live_resolved ? `${r(e.live_avg_r)} avg` : 'none decided yet'}
        title="This strategy's tracked signals on the Signals page, scored target / stop / timeout"
      />
    </div>
  )
}

function ReadRow({ x }: { x: SummaryRead }) {
  const dot = x.tone === 'pro' ? 'bg-up' : x.tone === 'con' ? 'bg-down' : 'bg-ink-muted/60'
  return (
    <li className="flex items-start gap-2 py-1">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <span className={`font-semibold ${x.measured ? 'text-ink' : 'text-ink-2'}`}>{x.label}</span>
          <span className="tabular-nums text-ink-2">{x.value}</span>
          <span
            className={`rounded px-1 text-[9.5px] font-semibold uppercase tracking-wider ${
              x.measured ? 'bg-up/10 text-up' : 'bg-ink-muted/10 text-ink-muted'
            }`}
            title={x.measured
              ? 'Proven Source\nIts own track record clears the bar (Source Accuracy, or the ledger for fair value)'
              : 'Unproven\nNo track record that clears the bar yet: context only, never changes the verdict'}
          >
            {x.measured ? 'Proven Source' : 'Unproven'}
          </span>
        </p>
        <p className="text-[11.5px] leading-snug text-ink-muted">{x.note}</p>
      </div>
    </li>
  )
}

function SetupActions({ code, s, onTracked }: { code: string; s: SummarySetup; onTracked: () => void }) {
  const canWrite = useCanWrite()
  const [busy, setBusy] = useState(false)
  const long = s.direction === 'LONG'
  const track = async () => {
    setBusy(true)
    try {
      await addTradeChance({
        code,
        timeframe: s.timeframe,
        strategy_id: s.strategy_id,
        anchor_signal_date: s.anchor_signal_date,
        anchor_mother_date: s.anchor_mother_date,
        anchor_mother_low: s.anchor_mother_low,
      })
      pushToast(`Tracking ${displayCode(code)} · ${s.strategy}`, { tone: 'success' })
      onTracked()
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* A paper order only makes sense once the setup has filled: paper has no
          stop orders, and a limit at an armed buy-stop's price would fill now. */}
      {/* …and not on a plan that can't be traded as drawn (its target at or
          below zero) — the reason shows instead */}
      {s.unworkable && <span className="rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-[11.5px] font-semibold text-warn">Plan not workable · no paper order</span>}
      {s.stage === 'TRIGGERED' && s.entry != null && !s.unworkable && (
        <button
          type="button"
          disabled={!canWrite}
          title={canWrite ? 'Paper order from this setup, sized from the stop' : CANNOT_WRITE_HINT}
          onClick={() =>
            openTicket({
              code,
              side: long ? 'BUY' : 'SELL',
              source: 'signal',
              sourceRef: s.chance_id != null ? String(s.chance_id) : null,
              strategyId: s.strategy_id,
              timeframe: s.timeframe,
              lastPrice: s.last_close,
              plan: { long, entry: s.entry as number, stop: s.stop, target: s.target },
              // not tracked yet: placing the order tracks it (and links them)
              track: s.tracked
                ? null
                : {
                    code,
                    timeframe: s.timeframe,
                    strategy_id: s.strategy_id,
                    anchor_signal_date: s.anchor_signal_date,
                    anchor_mother_date: s.anchor_mother_date,
                    anchor_mother_low: s.anchor_mother_low,
                  },
              onPlaced: () => onTracked(),
            })
          }
          className={`cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-40 ${
            long ? 'bg-up hover:bg-up/85' : 'bg-down hover:bg-down/85'
          }`}
        >
          {long ? '▲ Buy on Paper' : '▼ Sell on Paper'}
        </button>
      )}
      {s.tracked ? (
        <GoLink href="#/signals" size="md">
          Tracked on Signals
        </GoLink>
      ) : (
        <button
          type="button"
          onClick={track}
          disabled={busy || !canWrite}
          title={canWrite ? 'Follow it on the Signals page (stage, fill, result)' : CANNOT_WRITE_HINT}
          className="cursor-pointer rounded-md border border-edge px-2 py-1 text-[12px] font-semibold text-ink-2 hover:border-ink-muted hover:text-ink disabled:opacity-50"
        >
          {busy ? '…' : '＋ Track'}
        </button>
      )}
    </div>
  )
}

type SummaryRes = { data: SignalSummary | null; error: string | null; refresh: () => unknown }

/** The chart target that draws a setup annotated: the detector's own match,
 *  plus the setup's plan when it isn't the match's textbook one (Bounce
 *  Aggressive enters at the confirmation close, stop under the reversal). */
function targetFor(code: string, s: SummarySetup, m: SetupMatch): ChartTarget {
  const plan =
    s.strategy_id === 'bounce_aggressive' && s.entry != null && s.stop != null
      ? { entry: s.entry, stop: s.stop, target: s.target, rLabel: '2.5R', note: "Levels shown are this setup's plan (Bounce Aggressive)." }
      : undefined
  return { code, timeframe: s.timeframe, match: m.match, bounce: m.bounce, bfb: m.bfb, tt: m.tt, plan }
}

/** Fetches the match behind a setup (cache-only on the server) and opens the
 *  annotated chart for it: the main setup's button and the "Also live" chips. */
function useSetupChart(code: string) {
  const [target, setTarget] = useState<ChartTarget | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const open = async (s: SummarySetup) => {
    setBusy(`${s.strategy_id}|${s.timeframe}`)
    try {
      const m = await getSetupMatch(code, s.strategy_id, s.timeframe, s.signal_date)
      if (!m.match && !m.bounce && !m.bfb && !m.tt) {
        pushToast(`No ${s.strategy} formation in the saved ${tfWord(s.timeframe).toLowerCase()} bars yet. Open the price chart once to load them.`, { tone: 'info' })
        return
      }
      setTarget(targetFor(code, s, m))
    } catch (e) {
      pushToast(`Couldn't load the setup: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }
  const modal = <StrategyChartModal target={target} onClose={() => setTarget(null)} />
  return { open, busy, modal }
}

/** The setup's rules as a checklist (from the detector's match), with the
 *  buttons to see it drawn on the chart and to open it on the Signals page. */
function SetupCheck({ code, s, chart }: { code: string; s: SummarySetup; chart: ReturnType<typeof useSetupChart> }) {
  const [m, setM] = useState<SetupMatch | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let dead = false
    setM(null)
    setErr(false)
    getSetupMatch(code, s.strategy_id, s.timeframe, s.signal_date)
      .then((r) => !dead && setM(r))
      .catch(() => !dead && setErr(true))
    return () => {
      dead = true
    }
  }, [code, s.strategy_id, s.timeframe, s.signal_date])
  const rules = m ? setupRules(m) : []
  const busy = chart.busy === `${s.strategy_id}|${s.timeframe}`
  return (
    <div className="space-y-1.5 rounded-lg border border-hairline bg-page/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Setup Rules</p>
        {m && !m.exact && rules.length > 0 && (
          <span className="text-[11px] text-warn" title="The saved bars show this strategy's latest signal on another day than the setup's.">
            latest signal shown
          </span>
        )}
        <span className="ml-auto flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => void chart.open(s)}
            disabled={busy}
            title="The setup drawn on its bars: the formation, every rule, entry / stop / target"
            className="cursor-pointer rounded-md border border-brand/50 bg-brand/10 px-2 py-0.5 text-[11.5px] font-semibold text-brand hover:bg-brand/20 disabled:opacity-60"
          >
            {busy ? 'Loading…' : '📈 Verify on Chart'}
          </button>
          {/* already on the Signals page (its focus panel): no link to itself */}
          {!window.location.hash.startsWith('#/signals') && (
            <GoLink href={`#/signals/${encodeURIComponent(code)}/${s.strategy_id}-${s.timeframe}`} title="This setup on the Signals page: its tracked setups, stage, fill and result">
              Open in Signals
            </GoLink>
          )}
        </span>
      </div>
      {m === null && !err && <SkeletonBar className="h-12 w-full" />}
      {err && <p className="text-[12px] text-ink-muted">Rules unavailable right now. Verify on Chart still opens the bars.</p>}
      {m && rules.length === 0 && <p className="text-[12px] text-ink-muted">No formation in the saved bars yet. The chart loads them.</p>}
      {rules.length > 0 && (
        <ul className="grid gap-x-4 gap-y-0.5 @6xl/sum:grid-cols-2">
          {rules.map((r) => (
            <li key={r.label} className={`flex gap-1.5 text-[12.5px] leading-snug ${r.ok ? 'text-ink-2' : r.optional ? 'text-ink-muted' : 'text-warn'}`}>
              <span className={`shrink-0 font-bold ${r.ok ? 'text-up' : r.optional ? 'text-ink-muted' : 'text-warn'}`} aria-hidden>
                {r.ok ? '✓' : r.optional ? '○' : '✗'}
              </span>
              <span className="min-w-0">
                {r.label}
                {r.optional && <span className="text-ink-muted"> · bonus</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** One ticker's Signal Summary, polled every 10 minutes. Shared by the stock
 *  page's beacon and the card it opens, so both read the same fetch. */
export function useSignalSummary(code: string, earnings?: string | null): SummaryRes {
  return usePolling(() => getSignalSummary(code, earnings), 600_000, [code, earnings])
}

function setupName(key: string): string {
  const [id, tf] = [key.slice(0, key.lastIndexOf('-')), key.slice(key.lastIndexOf('-') + 1)]
  const name = id.split('_').map((w) => (w === 'bfb' ? 'BFB' : w[0].toUpperCase() + w.slice(1))).join(' ')
  return `${name} · ${tf === 'WEEK' ? 'Weekly' : 'Daily'}`
}

/** focusSetup: '{strategy_id}-{DAY|WEEK}' to open on that setup (a deep link). */
export function SignalSummaryCard({ code, res, focusSetup }: { code: string; res: SummaryRes; focusSetup?: string }) {
  // Background reads (unmeasured) fold away: they never change the verdict.
  const [showAll, setShowAll] = useState(false)
  // Which live setup the card shows: the lead (the verdict's) by default, or
  // any other one picked from the setup tabs.
  const [pick, setPick] = useState<string | null>(focusSetup ?? null)
  useEffect(() => setPick(focusSetup ?? null), [code, focusSetup])
  const chart = useSetupChart(code)
  const d = res.data
  // Measured reads first; background ones after (and the first to fold).
  const reads = d ? [...d.reads].sort((a, b) => Number(b.measured) - Number(a.measured)) : []
  const measuredN = reads.filter((x) => x.measured).length

  /* Fill the space: in the two-column layout the reads column shows as many
   * background reads as fit beside the left column, folding only the rest
   * under Show More. Every row stays rendered (so it can be measured) and the
   * list is clipped at the last row that fits. Single column: measured only. */
  const leftRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const [clip, setClip] = useState<{ h: number | null; hidden: number }>({ h: null, hidden: 0 })
  useLayoutEffect(() => {
    const measure = () => {
      const list = listRef.current
      if (!list) return
      const rows = [...list.children] as HTMLElement[]
      const top = list.getBoundingClientRect().top
      const bottoms = rows.map((r) => r.getBoundingClientRect().bottom - top)
      // collapsed: only the proven reads; the unproven ones wait behind Show More
      const shown = measuredN
      const hidden = rows.length - shown
      const h = hidden > 0 ? (shown > 0 ? bottoms[shown - 1] : 0) : null
      setClip((c) => (c.h === h && c.hidden === hidden ? c : { h, hidden }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (cardRef.current) ro.observe(cardRef.current)
    if (leftRef.current) ro.observe(leftRef.current)
    return () => ro.disconnect()
  })

  if (d === null && !res.error)
    return (
      <div className="rounded-2xl border border-hairline bg-surface p-4">
        <SkeletonBar className="mb-3 h-6 w-64" />
        <SkeletonBar className="h-20 w-full rounded-xl" />
      </div>
    )
  if (!d)
    return (
      <div className="rounded-2xl border border-hairline bg-surface p-4 text-sm text-ink-muted">
        Signal Summary unavailable: {res.error}
      </div>
    )

  const v = VERDICT[d.verdict]
  const lead = d.setup
  const all = lead ? [lead, ...d.others] : []
  const keyOf = (x: SummarySetup) => `${x.strategy_id}-${x.timeframe}`
  const s = all.find((x) => keyOf(x) === pick) ?? lead
  const isLead = s === lead
  // a linked setup that's no longer live (stopped, filled out, expired)
  const gone = !!focusSetup && pick === focusSetup && !all.some((x) => keyOf(x) === focusSetup)
  const blockers = isLead ? (d.blockers.length > 1 ? d.blockers : []) : (s?.blockers ?? []).slice(1) // the first is the headline
  const long = s ? s.direction === 'LONG' : true
  // The top row follows the setup being shown: tapping a non-lead setup shows
  // ITS verdict and reason (its Buy / Track buttons act on it too), so a green
  // Ready never sits beside a Caution setup's trade buttons.
  const sv = !isLead && s?.verdict ? VERDICT[s.verdict] : v
  const headline = isLead || !s ? d.headline : s.blockers[0] ?? `${s.strategy} (${tfWord(s.timeframe).toLowerCase()}): ${sv.hint}`
  return (
    <div ref={cardRef} className={`ui-rise @container/sum rounded-2xl border bg-surface p-3.5 ${sv.ring}`}>
      {/* Every live setup on this ticker, one tab each — at the top: the
          verdict row below follows the one picked */}
      {all.length > 1 && (
        <div className="mb-3 space-y-1.5">
          <div className="grid grid-cols-2 gap-2 pb-1">
            {all.map((o, i) => {
              const on = o === s
              const up = o.direction === 'LONG'
              const ov = i === 0 ? v : o.verdict ? VERDICT[o.verdict] : null
              return (
                <button
                  type="button"
                  key={keyOf(o)}
                  onClick={() => setPick(keyOf(o))}
                  aria-pressed={on}
                  title={i === 0 ? 'The best setup: it sets the verdict' : 'Tap to see this setup'}
                  className={`relative flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                    on ? `${ov?.panel ?? 'border-brand/60 bg-brand/10'} border-2 shadow-sm` : 'border-hairline bg-page/30 opacity-80 hover:border-edge hover:opacity-100'
                  }`}
                >
                  <span className={`text-[13px] font-bold ${up ? 'text-up' : 'text-down'}`}>{up ? '▲' : '▼'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold leading-tight text-ink">{o.strategy}</span>
                    {/* the pill sits on the sub line when narrow, at the right when wide */}
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-ink-muted">
                      {tfWord(o.timeframe)} · {STAGE[o.stage] ?? o.stage}
                      {ov && <span className={`rounded-full px-1.5 py-px text-[10px] font-bold @sm/sum:hidden ${ov.cls}`}>{ov.label}</span>}
                    </span>
                  </span>
                  {ov && <span className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold @sm/sum:inline ${ov.cls}`}>{ov.label}</span>}
                  {/* the pointer: this tab drives the panel below (tabs are switchable) */}
                  {on && all.length > 1 && (
                    <span aria-hidden className="pointer-events-none absolute -bottom-[10px] left-1/2 z-10 h-4 w-4 -translate-x-1/2 rotate-45 overflow-hidden bg-surface">
                      <span className={`absolute inset-0 border-r-2 border-b-2 ${ov?.panel ?? 'border-brand/60 bg-brand/10'}`} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Verdict: icon, verdict + reason, then the trade buttons */}
      <div className={`rounded-xl border p-3 ${sv.panel}`}>
        <div className="flex items-start gap-3">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ring-2 ring-current/30 ${sv.cls}`} title={sv.hint}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={sv.icon} />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className={`text-[10.5px] font-bold uppercase tracking-wider ${sv.text}`}>{sv.label}</p>
            <p className="text-[14px] font-semibold leading-snug text-ink [text-wrap:pretty]">{headline}</p>
          </div>
        </div>
        {/* no setup: nothing to act on, so no actions and no verdict guide */}
        {s && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 @sm/sum:pl-[3.25rem]">
            <SetupActions code={code} s={s} onTracked={() => void res.refresh()} />
            <InfoTip side="bottom" maxWidth="24rem" content={HOW} />
          </div>
        )}
        {!isLead && (
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-muted">
            Showing {s?.strategy} ({sv.label}). {displayCode(code)}'s best setup is{' '}
            <button type="button" onClick={() => setPick(keyOf(lead!))} className="cursor-pointer font-semibold text-ink-2 underline decoration-dotted underline-offset-2 hover:text-ink">
              {lead!.strategy} · {tfWord(lead!.timeframe)}
            </button>{' '}
            (<span className={`font-semibold ${v.text}`}>{v.label}</span>): tap it to trade that one.
          </p>
        )}
      </div>

      {/* Wide (Signals focus panel): two columns, the setup, its rules and
          its measured edge on the left, the supporting reads on the right (the
          trade buttons sit top-right in the verdict row). Narrow (the stock
          page's 30rem panel, phones): one column. */}
      <div className={`mt-3 grid gap-3 ${s ? '@4xl/sum:grid-cols-2 @4xl/sum:gap-x-5' : ''}`}>
      {s && (
        <div ref={leftRef} className="min-w-0 space-y-3">
          {gone && (
            <p className="rounded-lg border border-hairline bg-page/40 px-3 py-1.5 text-[12px] text-ink-muted">
              The setup you opened ({setupName(focusSetup!)}) isn't live any more. Showing the current setups instead.
            </p>
          )}
          {/* 1 · The setup: direction + the plan in one strip, what it is below */}
          <div className="space-y-1.5">
            {/* narrow: Long on its own row above the four prices; wide: one strip */}
            <div className="grid grid-cols-4 gap-y-1.5 rounded-xl border border-hairline bg-page/40 py-2 tabular-nums @sm/sum:grid-cols-[auto_repeat(4,minmax(0,1fr))] @sm/sum:divide-x @sm/sum:divide-hairline">
              <span className={`col-span-4 flex items-center px-3 text-[14px] font-bold @sm/sum:col-span-1 @sm/sum:text-[15px] ${long ? 'text-up' : 'text-down'}`}>{long ? '▲ Long' : '▼ Short'}</span>
              {(
                [
                  [s.stage === 'ARMED' ? 'Trigger' : 'Entry', s.entry, 'text-ink'],
                  ['Stop', s.stop, 'text-down'],
                  ['Target', s.target, 'text-up'],
                  ['Now', s.last_close, 'text-ink-2'],
                ] as const
              ).map(([k, val, cls]) => (
                <span key={k} className="min-w-0 border-l border-hairline px-1.5 text-center first-of-type:border-l-0 @sm/sum:border-l-0 @sm/sum:px-2">
                  <span className="block text-[10.5px] text-ink-muted">{k}</span>
                  <span className={`block truncate text-[14px] font-bold ${cls}`}>{px(val ?? null)}</span>
                </span>
              ))}
            </div>
            <p className="text-[12px] text-ink-muted">
              <span className="font-semibold text-ink-2">{s.strategy}</span> · {tfWord(s.timeframe)} · {STAGE[s.stage] ?? s.stage}
              {s.stage === 'TRIGGERED' && s.bars_since != null && ` ${s.bars_since === 0 ? 'on the latest bar' : `${s.bars_since} bar${s.bars_since === 1 ? '' : 's'} ago`}`}
              {' · '}
              {s.label}
              {s.signal_date && ` · signal ${s.signal_date}`}
            </p>
          </div>

          {/* 1b · Verify it: the rules, the annotated chart, the Signals page */}
          <SetupCheck code={code} s={s} chart={chart} />

          {/* 2 · The measured edge */}
          {s && isLead && d.edge && (
            <div className="space-y-1.5">
              <p className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                Edge · Win Rate · Avg R
                <span className={`rounded-full border px-1.5 py-px text-[10px] normal-case tracking-normal ${EDGE[d.edge.status].cls}`}>
                  {EDGE[d.edge.status].label}
                </span>
              </p>
              <EdgeRow e={d.edge} code={code} />
            </div>
          )}

          {/* 3 · What argues against it (the first is already the headline) */}
          {s && blockers.length > 0 && (
            <ul className="space-y-0.5 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2">
              {blockers.map((b) => (
                <li key={b} className="text-[12.5px] text-ink-2">
                  <span className="mr-1.5 text-warn">⚠</span>
                  {b}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="min-w-0 space-y-3">
      {/* Supporting reads */}
      {d.reads.length > 0 && (
        <div className="rounded-xl border border-hairline bg-page/30 px-3 pt-2.5 pb-2">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
            {s ? 'Supporting Reads' : 'What Else Says Something'}
          </p>
          {d.ledger_note && <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">{d.ledger_note}</p>}
          <ul
            ref={listRef}
            className="divide-y divide-hairline/60 overflow-hidden"
            style={!showAll && clip.h != null ? { maxHeight: clip.h } : undefined}
          >
            {reads.map((x) => (
              <ReadRow key={x.key} x={x} />
            ))}
          </ul>
          {clip.hidden > 0 && (
            <ShowMoreButton extra={clip.hidden} open={showAll} onToggle={() => setShowAll((v) => !v)} noun="unproven reads" lessLabel="Hide Unproven Reads" className="mt-1" />
          )}
        </div>
      )}
      </div>
      </div>
      {chart.modal}
    </div>
  )
}

/* ---- Stock page beacon -----------------------------------------------------
 * The summary no longer takes the top of the stock page. A live setup shows as
 * a blinking verdict pill in the header; once the header scrolls away, a
 * floating button carries the same blink. Either opens the full card in a
 * panel: a bottom sheet on phones, a floating panel at the right on desktop.
 * No setup = a quiet, static "No Setup" pill and no floating button. */

const setupLine = (d: SignalSummary) =>
  d.setup ? `${d.setup.direction === 'LONG' ? '▲' : '▼'} ${d.setup.strategy} · ${tfWord(d.setup.timeframe)}` : null

/** A dot that keeps blinking while there is a setup: a solid core plus an
 *  expanding ring. Under reduced motion only the static core is shown. */
function PingDot({ verdict, size = 'sm' }: { verdict: SummaryVerdict; size?: 'sm' | 'lg' }) {
  const v = VERDICT[verdict]
  const dim = size === 'lg' ? 'h-3 w-3' : 'h-2 w-2'
  return (
    <span className={`relative inline-flex shrink-0 ${dim}`} aria-hidden>
      {verdict !== 'NO_SETUP' && (
        <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 motion-safe:animate-ping ${v.dot}`} />
      )}
      <span className={`relative inline-flex rounded-full ${dim} ${v.dot}`} />
    </span>
  )
}

/** Where the panel opens from: the header pill (drop down under it) or the
 *  floating button (rise above it). */
type PanelAnchor = { rect: DOMRect; from: 'pill' | 'fab' }
const PANEL_W = 480 // md:w-[30rem]
const GAP = 8

/** Desktop placement next to the control that opened it, kept on screen. */
function anchorStyle(a: PanelAnchor | null): CSSProperties | undefined {
  if (!a) return undefined
  const vw = document.documentElement.clientWidth
  const vh = window.innerHeight
  const { rect } = a
  if (a.from === 'fab') {
    const bottom = vh - rect.top + GAP
    return {
      right: Math.max(16, vw - rect.right),
      bottom,
      maxHeight: vh - bottom - 16,
      transformOrigin: 'bottom right',
    }
  }
  const left = Math.min(Math.max(16, rect.left), vw - PANEL_W - 16)
  const top = rect.bottom + GAP
  // a pill near the bottom of the screen: open upward instead
  if (vh - top < 360 && rect.top > vh - top) {
    const bottom = vh - rect.top + GAP
    return { left, bottom, maxHeight: vh - bottom - 16, transformOrigin: `${rect.left - left + 16}px bottom` }
  }
  return { left, top, maxHeight: vh - top - 16, transformOrigin: `${rect.left - left + 16}px top` }
}

function SignalPanel({
  code,
  res,
  anchor,
  onClose,
}: {
  code: string
  res: SummaryRes
  anchor: PanelAnchor | null
  onClose: () => void
}) {
  useScrollLock(true)
  const compact = useIsCompact()
  const overlay = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useSheetGestures(compact, overlay, sheet, body, onClose)
  const pos = compact ? undefined : anchorStyle(anchor)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    // Scroll is locked while it's open, so a wheel on the backdrop never moves
    // the page — it closes the panel instead, like every other pop-up. A phone
    // drags the sheet down to close (useSheetGestures).
    // (Scrolling inside the panel's own content still scrolls it.)
    <div
      ref={overlay}
      className="ui-fade fixed inset-0 z-50 overscroll-none bg-black/50 md:bg-black/20"
      onClick={onClose}
      onWheel={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={sheet}
        role="dialog"
        aria-label={`Signal Summary for ${displayCode(code)}`}
        onClick={(e) => e.stopPropagation()}
        style={pos}
        className={
          compact
            ? 'ui-sheet fixed inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-2xl border-t border-hairline bg-page shadow-2xl'
            : `ui-pop fixed flex w-[30rem] flex-col rounded-2xl border border-hairline bg-page shadow-[0_24px_60px_-12px_rgba(0,0,0,0.75)] ${
                pos ? '' : 'right-6 top-20 max-h-[calc(100vh-7rem)]'
              }`
        }
      >
        {/* the grab handle + title row: drag down to close on a phone */}
        <div data-sheet-handle className={`shrink-0 ${compact ? 'touch-none' : ''}`}>
        {compact && <span aria-hidden className="mx-auto mt-2 block h-1 w-10 rounded-full bg-edge" />}
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Signal Summary · <span className="text-ink">{displayCode(code)}</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer rounded-md px-2 py-0.5 text-lg leading-none text-ink-muted hover:text-ink"
          >
            ✕
          </button>
        </div>
        </div>
        <div ref={body} className="overflow-y-auto overscroll-contain px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <SignalSummaryCard code={code} res={res} />
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The header pill + the panel. In the Quick-view drawer (`inline`) the card
 *  opens in place under the header instead, since a fixed panel would float
 *  over the page behind the drawer. `compact`: the small copy that rides in the
 *  sticky header strip / pill bar once the title row has scrolled away (it
 *  replaced the old bottom-right floating button). */
export function SignalBeacon({
  code,
  res,
  inline = false,
  inlineOpen = false,
  onToggleInline,
  compact = false,
}: {
  code: string
  res: SummaryRes
  compact?: boolean
  inline?: boolean
  inlineOpen?: boolean
  onToggleInline?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null)
  const openFrom = (from: PanelAnchor['from']) => (e: MouseEvent<HTMLElement>) => {
    setAnchor({ rect: e.currentTarget.getBoundingClientRect(), from })
    setOpen(true)
  }
  useEffect(() => setOpen(false), [code])

  const d = res.data
  if (!d) return res.error || compact ? null : <SkeletonBar className="h-6 w-28 rounded-full" />
  const v = VERDICT[d.verdict]
  const live = d.verdict !== 'NO_SETUP'
  const line = setupLine(d)
  return (
    <>
      <button
        data-signal-beacon
        type="button"
        onClick={inline ? onToggleInline : openFrom('pill')}
        aria-expanded={inline ? inlineOpen : open}
        title={`${d.headline} · tap for the full Signal Summary`}
        className={`group inline-flex max-w-full shrink-0 cursor-pointer items-center rounded-full border text-xs transition hover:brightness-110 ${v.ring} ${v.cls} ${
          compact ? 'gap-1.5 py-0.5 pl-2 pr-2' : 'gap-2 py-1 pl-2.5 pr-1'
        }`}
      >
        <PingDot verdict={d.verdict} />
        <span className="font-bold tracking-wide">{compact ? v.label : live ? `Signal · ${v.label}` : v.label}</span>
        {line && <span className={`hidden truncate font-medium text-ink-2 ${compact ? '2xl:inline' : 'sm:inline'}`}>{line}</span>}
        {!compact && <ExpandIcon open={inline ? inlineOpen : open} size="sm" />}
      </button>

      {open && <SignalPanel code={code} res={res} anchor={anchor} onClose={() => setOpen(false)} />}
    </>
  )
}
