import { TradeChip } from '../orders/TradeChip'
import { QuickTradeButton } from '../orders/QuickTradeButton'
import type { TicketRequest } from '../../lib/orderTicket'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { addTradeChance, getCandles } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { stockHref } from '../../hooks/useHashRoute'
import { runFunnel, scanMoreFunnel, setFunnelConfig, useFunnel } from '../../lib/funnelStore'
import { usePolling } from '../../hooks/usePolling'
import { ErrorNote } from '../ui/ErrorNote'
import { SearchableSelect } from '../ui/SearchableSelect'
import { WatchlistButton } from '../ui/WatchlistButton'
import { displayCode } from '../../lib/format'
import type { TrackableStrategy,
  Account,
  BfbMatch,
  ThirtyTurnMatch,
  BounceMatch,
  FsMatch,
  ScreenerFilter,
  SetupState,
  Timeframe,
} from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { Hint } from '../ui/Hint'
import { Modal } from '../ui/Modal'
import { StrategyChart } from '../charts/StrategyChart'

// ---- Force Strike funnel definitions ----------------------------------------

/* Base swing screen: liquid, mid-to-large-cap names.
 *
 * Liquidity is DOLLAR volume, not share count. It used to be ≥1M shares/day
 * with a $500 price cap, and the two together dropped the market's leaders:
 * a $1,000 stock trading 800k shares moves $800M a day yet failed the share
 * rule, while a $15 stock passed on $15M. Measured on the live screener
 * (2026-10-02): the old rules kept 1,222 names and excluded 66 stocks above
 * $500 with mcap ≥ $2B and ≥ $20M/day — MSFT, META, LLY, COST, MA, GS, CAT,
 * AMD, MU, ASML … — plus mid-priced large caps like WTW and CPAY. This set
 * keeps 1,352: it adds those and drops ~28 cheap names that cleared 1M
 * shares on under $25M a day.
 *
 * The 300k-share floor stays as a second check so a single huge print on a
 * thinly-held name can't carry the dollar average alone. moomoo's N-day
 * VOLUME/TURNOVER are SUMS over the window, hence the ×20. */
export const FS_BASE: ScreenerFilter[] = [
  { family: 'simple', field: 'CUR_PRICE', min: 10 },
  { family: 'simple', field: 'MARKET_VAL', min: 2e9 },
  { family: 'simple', field: 'TURNOVER', min: 50e6 * 20, days: 20 },
  { family: 'simple', field: 'VOLUME', min: 300e3 * 20, days: 20 },
]

const ind = (field1: string, relation: string, field2: string): ScreenerFilter => ({
  family: 'indicator',
  field1,
  relation,
  field2,
  ktype: 'K_DAY',
})

/** A funnel context. `only`, when set, keeps just the formation matches whose
 *  detected context list contains it (e.g. FORCE_BOTTOM) — used where the
 *  server-side pre-filter can only approximate and the precise pattern is
 *  confirmed by the formation scan. */
export const FS_CONTEXTS: Record<
  string,
  { label: string; sub: string; filters: ScreenerFilter[]; only?: string }
> = {
  t20: {
    label: 'Test 20 SMA',
    sub: 'Uptrend, pullback into the 20 SMA',
    filters: [ind('MA60', 'MORE', 'MA250'), ind('PRICE', 'LESS', 'MA20'), ind('PRICE', 'MORE', 'MA60')],
    only: 'TEST_20SMA',
  },
  t50: {
    label: 'Test 50 SMA (~MA60)',
    sub: 'Uptrend, deeper pullback into the 50 SMA',
    filters: [ind('MA60', 'MORE', 'MA250'), ind('PRICE', 'LESS', 'MA60'), ind('PRICE', 'MORE', 'MA250')],
    only: 'TEST_50SMA',
  },
  t100: {
    label: 'Test 100 SMA (~MA120)',
    sub: 'Uptrend, pullback into the ~100 SMA',
    // Server has no MA100 — bracket the ~100 region between MA60 and MA120; the
    // true 100 SMA test is confirmed by the scan.
    filters: [ind('MA60', 'MORE', 'MA250'), ind('PRICE', 'LESS', 'MA60'), ind('PRICE', 'MORE', 'MA120')],
    only: 'TEST_100SMA',
  },
  t150: {
    label: 'Test 150 SMA (~MA120)',
    sub: 'Uptrend, deep pullback into the ~150 SMA',
    // Server has no MA150 — bracket the ~150 region (below MA120, above MA250);
    // the true 150 SMA test is confirmed by the scan.
    filters: [ind('MA60', 'MORE', 'MA250'), ind('PRICE', 'LESS', 'MA120'), ind('PRICE', 'MORE', 'MA250')],
    only: 'TEST_150SMA',
  },
  t200: {
    label: 'Test 200 SMA (~MA250)',
    sub: 'Price approaching the long-term MA',
    filters: [ind('PRICE', 'LESS', 'MA120'), ind('PRICE', 'MORE', 'MA250')],
    only: 'TEST_200SMA',
  },
  fbottom: {
    label: 'Force bottom (double bottom)',
    sub: 'False break of a prior swing low — W-shaped reversal',
    // Pre-filter to names in a pullback (below the 20 & 60 SMAs, where a second
    // bottom forms); the double-bottom itself is confirmed by the scan.
    filters: [ind('PRICE', 'LESS', 'MA20'), ind('PRICE', 'LESS', 'MA60')],
    only: 'FORCE_BOTTOM',
  },
}

const SCAN_PAGE = 30

const TF_LABEL: Record<string, string> = {
  '15m': '15-min',
  '30m': '30-min',
  '60m': '60-min',
  DAY: 'Daily',
  WEEK: 'Weekly',
}

// Candle lookback per timeframe so SMA200 has history without over-fetching
// intraday (which moomoo quotas harder).
const CHART_DAYS: Record<Timeframe, number> = {
  '15m': 15,
  '30m': 25,
  '60m': 45,
  DAY: 430,
  WEEK: 430,
}

// ---- chart modal -------------------------------------------------------------

export type ChartTarget = {
  code: string
  match?: FsMatch
  setup?: SetupState // still-forming (ARMED/WATCHING) — draws a partial annotation
  bounce?: BounceMatch // Bounce strategy annotation (EMAs + reversal/confirmation)
  bfb?: BfbMatch // Breakout From Base annotation (resistance + breakout candle)
  tt?: ThirtyTurnMatch // Thirty Turn annotation (EMA30 test + Turn-Up Day)
  timeframe: Timeframe
  // Opened from a backtest trade: the run's ACTUAL plan (its Target R, not the
  // strategy's textbook default), so the chart's entry/stop/target follow the
  // backtest setup instead of the signal's canonical levels.
  plan?: { entry: number; stop: number; target: number | null; rLabel: string; note?: string }
  // A measure box to pre-draw (Source Accuracy uses it to mark a scored call's
  // entry → resolved move over the days it took).
  measure?: { date1: string; price1: number; date2: string; price2: number }
}

/** Days of history to fetch. For a HISTORICAL match (e.g. a backtest trade from
 *  last year) the default recent window would end after the formation — so we
 *  reach back past the first annotated bar (+ warmup) so every mark is on
 *  screen. Intraday stays fixed (its history is quota-limited). */
function lookbackDays(target: ChartTarget): number {
  const base = CHART_DAYS[target.timeframe]
  const m = target.match
  if (!m || target.timeframe === '15m' || target.timeframe === '30m' || target.timeframe === '60m') {
    return base
  }
  const anchor = m.prior_low_date || m.mother_date // earliest annotated bar
  const since = Math.ceil((Date.now() - new Date(anchor + 'T00:00:00').getTime()) / 86_400_000)
  if (!Number.isFinite(since) || since <= 0) return base
  // 450 = warmup for the SMAs; a 200-SMA is exact once its 200 bars exist, so it
  // needs no convergence runway (unlike the EMA path below).
  return Math.min(4000, Math.max(base, since + 450))
}

/** Same reach-back for a historical bounce trade's chart. */
function bounceLookbackDays(target: ChartTarget): number {
  const base = CHART_DAYS[target.timeframe]
  const b = target.bounce
  if (!b || target.timeframe === '15m' || target.timeframe === '30m' || target.timeframe === '60m') {
    return base
  }
  const since = Math.ceil(
    (Date.now() - new Date(b.reversal_date + 'T00:00:00').getTime()) / 86_400_000,
  )
  if (!Number.isFinite(since) || since <= 0) return base
  // +1400 (not 450): the 200-EMA is SMA-seeded and must converge, so it needs
  // ~1000 bars of warmup before the reversal or it plots low and disagrees with
  // the detector. Matches _LOOKBACK_DAYS / the backtest chart.
  return Math.min(4000, Math.max(base, since + 1400))
}

/** Reach-back for a historical BFB trade — back to the base start so the whole
 *  consolidation is on screen, plus warmup for the SMAs. */
function bfbLookbackDays(target: ChartTarget): number {
  const base = CHART_DAYS[target.timeframe]
  const b = target.bfb
  if (!b || target.timeframe === '15m' || target.timeframe === '30m' || target.timeframe === '60m') {
    return base
  }
  const since = Math.ceil(
    (Date.now() - new Date(b.base_start_date + 'T00:00:00').getTime()) / 86_400_000,
  )
  if (!Number.isFinite(since) || since <= 0) return base
  return Math.min(4000, Math.max(base, since + 450)) // + warmup for the SMAs (exact at 200 bars)
}

/** Reach-back for a Thirty Turn signal: EMA150 is SMA-seeded and must converge
 *  (like the bounce EMAs), so ~1400 days of warmup before the test. */
function ttLookbackDays(target: ChartTarget): number {
  const base = CHART_DAYS[target.timeframe]
  const t = target.tt
  if (!t || target.timeframe === '15m' || target.timeframe === '30m' || target.timeframe === '60m') return base
  const since = Math.ceil((Date.now() - new Date(t.touch_date + 'T00:00:00').getTime()) / 86_400_000)
  if (!Number.isFinite(since) || since <= 0) return base
  return Math.min(4000, Math.max(base, since + 1400))
}

function ChartBody({ target, actionsEl }: { target: ChartTarget; actionsEl: HTMLElement | null }) {
  const candles = usePolling(
    () =>
      getCandles(
        target.code,
        target.bounce
          ? bounceLookbackDays(target)
          : target.bfb
            ? bfbLookbackDays(target)
            : target.tt
              ? ttLookbackDays(target)
              : lookbackDays(target),
        target.timeframe,
      ),
    600_000,
    [
      target.code,
      target.timeframe,
      target.match?.exe_date,
      target.bounce?.confirm_date,
      target.bfb?.breakout_date,
      target.tt?.signal_date,
    ],
  )
  // Quick Trade from the plan this chart draws (a backtest's own plan first)
  const sig = target.bounce
    ? { p: target.bounce, id: 'bounce', name: 'Bounce', long: target.bounce.direction === 'LONG' }
    : target.bfb
      ? { p: target.bfb, id: 'breakout_from_base', name: 'Breakout From Base', long: true }
      : target.tt
        ? { p: target.tt, id: 'thirty_turn', name: 'Thirty Turn', long: true }
        : target.match
          ? { p: { entry: target.match.close, stop: target.match.strike_low, target: target.match.target }, id: 'bullish_force_strike', name: 'Force Strike', long: true }
          : null
  const lv = target.plan ?? (sig ? { entry: sig.p.entry, stop: sig.p.stop, target: sig.p.target } : null)
  const long = sig?.long ?? true
  const last = [...(candles.data ?? [])].reverse().find((c) => c.close != null)?.close ?? null
  // no plan: a buy still gets a stop 1.5x the 14-bar ATR under the last close
  const atrStop = (() => {
    const real = (candles.data ?? []).filter((c) => c.high != null && c.low != null && c.close != null)
    if (lv || real.length < 15 || last == null) return null
    let sum = 0
    for (let i = real.length - 14; i < real.length; i++) {
      const c = real[i]
      const pc = real[i - 1].close as number
      sum += Math.max((c.high as number) - (c.low as number), Math.abs((c.high as number) - pc), Math.abs((c.low as number) - pc))
    }
    return Math.round((last - 1.5 * (sum / 14)) * 100) / 100
  })()
  const from = target.plan
    ? `this backtest trade's plan (${target.plan.rLabel})`
    : sig
      ? `the ${sig.name} setup`
      : atrStop != null
        ? 'the last price, 1.5×ATR stop'
        : 'the last price (no plan on the chart)'
  const quick = (): TicketRequest => ({
    code: target.code,
    side: long ? 'BUY' : 'SELL',
    source: 'strategy',
    strategyId: sig?.id ?? null,
    timeframe: target.timeframe,
    lastPrice: last,
    suggestedStop: atrStop,
    plan: lv ? { long, entry: lv.entry, stop: lv.stop, target: lv.target } : undefined,
  })
  return (
    <>
      {/* Quick Trade sits in the modal's header (beside ✕), not a row of its own */}
      {actionsEl && createPortal(<QuickTradeButton req={quick} from={from} />, actionsEl)}
      <StrategyChart
        code={target.code}
        candles={candles.data}
        match={target.match}
        setup={target.setup}
        bounce={target.bounce}
        bfb={target.bfb}
        tt={target.tt}
        timeframe={target.timeframe}
        planOverride={target.plan}
        measure={target.measure}
        loading={candles.data === null && !candles.error}
      />
      {candles.error && <ErrorNote onRetry={candles.refresh} className="mt-2">Chart: {candles.error}</ErrorNote>}
    </>
  )
}

export function StrategyChartModal({
  target,
  onClose,
}: {
  target: ChartTarget | null
  onClose: () => void
}) {
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null)
  return (
    <Modal
      open={target != null}
      onClose={onClose}
      actions={<span ref={setActionsEl} className="contents" />}
      title={
        target ? (
          <>
            {displayCode(target.code)}
            {/* what the chart shows, on the ticker's line (phones: below it) */}
            <span className="block whitespace-normal text-xs font-normal text-ink-muted md:ml-2.5 md:inline">
              {chartSubtitle(target)}
            </span>
          </>
        ) : (
          ''
        )
      }
      width="max-w-7xl"
      sheet
    >
      {target && <ChartBody target={target} actionsEl={actionsEl} />}
    </Modal>
  )
}

function chartSubtitle(target: ChartTarget): string {
  return target.bounce
    ? `Bounce (${target.bounce.direction.toLowerCase()}) — annotated setup`
    : target.bfb
      ? 'Breakout From Base — annotated formation'
      : target.tt
        ? 'Thirty Turn — EMA30 test + Turn-Up Day'
        : target.match
          ? 'Bullish Force Strike — annotated formation'
          : `${TF_LABEL[target.timeframe ?? 'DAY']} candlesticks`
}

// ---- funnel stepper ----------------------------------------------------------

type FunnelStage = 'idle' | 'base' | 'context' | 'scan' | 'done'

export function Step({
  n,
  title,
  sub,
  help,
  state,
  count,
}: {
  n: number
  title: string
  sub: string
  /** How this stage actually runs (the mechanism), shown only when Help is on —
   *  a line below the criteria explaining what the funnel does at this step. */
  help?: string
  state: 'idle' | 'running' | 'done'
  count?: number | null
}) {
  return (
    <div
      className={`min-w-44 flex-1 rounded-lg border px-4 py-3 ${
        state === 'done'
          ? 'border-up/40'
          : state === 'running'
            ? 'animate-pulse border-[rgba(139,92,246,0.6)]'
            : 'border-hairline'
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
            state === 'done'
              ? 'bg-up text-black'
              : state === 'running'
                ? 'bg-[#8b5cf6] text-white'
                : 'bg-edge text-ink-2'
          }`}
        >
          {state === 'done' ? '✓' : n}
        </span>
        <span className="text-sm font-semibold text-ink-2">{title}</span>
        {count != null && (
          <span className="ml-auto text-sm font-bold tabular-nums text-ink">
            {count.toLocaleString()}
          </span>
        )}
      </div>
      <Hint className="mt-1">{sub}</Hint>
      {help && (
        <Hint className="mt-1.5 border-t border-hairline/60 pt-1.5 italic">{help}</Hint>
      )}
    </div>
  )
}

// ---- results list ------------------------------------------------------------

/** "Track" a setup into the Signals page. Anchors to the matched formation
 *  when one is supplied so re-verification follows it: the Force Strike
 *  mother bar, or a Bounce / BFB signal bar (`anchorSignalDate`). */
export function TrackButton({
  code,
  timeframe,
  contextKey,
  anchor,
  strategyId = 'bullish_force_strike',
  anchorSignalDate,
}: {
  code: string
  timeframe: Timeframe
  contextKey?: string
  anchor?: { mother_date: string; mother_low: number }
  strategyId?: TrackableStrategy
  anchorSignalDate?: string
}) {
  const [state, setState] = useState<'idle' | 'adding' | 'done' | 'err'>('idle')
  const canWrite = useCanWrite()
  const tf = timeframe === 'DAY' || timeframe === 'WEEK' ? timeframe : 'DAY'
  const add = async () => {
    setState('adding')
    try {
      await addTradeChance({
        code,
        timeframe: tf,
        context_key: contextKey,
        anchor_mother_date: anchor?.mother_date,
        anchor_mother_low: anchor?.mother_low,
        strategy_id: strategyId,
        anchor_signal_date: anchorSignalDate,
      })
      setState('done')
    } catch {
      setState('err')
    }
  }
  if (state === 'done') {
    return (
      <a href="#/signals" className="text-[11px] font-semibold text-up hover:underline" title="Open Signals">
        ✓ Tracked
      </a>
    )
  }
  return (
    <button
      type="button"
      onClick={add}
      disabled={state === 'adding' || !canWrite}
      title={canWrite ? 'Track in the Signals panel' : CANNOT_WRITE_HINT}
      className="cursor-pointer rounded border border-edge px-1.5 py-px text-[11px] font-semibold text-ink-2 hover:text-ink disabled:opacity-50"
    >
      {state === 'adding' ? '…' : state === 'err' ? 'retry' : '＋ Track'}
    </button>
  )
}

const STAGE_BADGE: Record<string, { label: string; cls: string }> = {
  TRIGGERED: { label: 'Ready · Buy', cls: 'border-up/50 bg-up/10 text-up' },
  ARMED: { label: 'Armed · waiting EXE', cls: 'border-warn/50 bg-warn/10 text-warn' },
  WATCHING: { label: 'Watching · coil', cls: 'border-edge text-ink-2' },
}

/** Actionable chances (fresh triggers + armed/watching coils) from the scan. */
function SetupList({
  setups,
  account,
  timeframe,
  contextKey,
  onChart,
}: {
  setups: SetupState[]
  account: Account
  timeframe: Timeframe
  contextKey?: string
  onChart: (s: SetupState) => void
}) {
  if (setups.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        No actionable chance in the scanned stocks — no fresh trigger (EXE within ~2 bars, not
        stopped out) and no forming coil at this context.
      </p>
    )
  }
  return (
    <ul className="space-y-2 text-sm">
      {setups.map((s) => {
        const badge = STAGE_BADGE[s.stage] ?? STAGE_BADGE.WATCHING
        const fresh =
          s.stage === 'TRIGGERED' && s.bars_since_exe != null
            ? s.bars_since_exe === 0
              ? 'EXE today'
              : `EXE ${s.bars_since_exe} bar${s.bars_since_exe === 1 ? '' : 's'} ago`
            : null
        return (
          <li key={s.code} className="rounded-lg border border-hairline bg-page/40 p-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`rounded border px-1.5 py-px text-[10px] font-bold uppercase ${badge.cls}`}>
                {badge.label}
              </span>
              <a href={stockHref(s.code, account)} className="font-semibold ticker-link">
                {displayCode(s.code)}
              </a>
              <WatchlistButton code={s.code} variant="icon" />
              {fresh && <span className="text-[12px] text-ink-muted">{fresh}</span>}
              {s.contexts.map((c) => (
                <span
                  key={c}
                  className="rounded border border-edge px-1 py-px text-[10px] font-semibold uppercase text-ink-muted"
                >
                  {c.replace(/_/g, ' ')}
                </span>
              ))}
              <button
                type="button"
                onClick={() => onChart(s)}
                className="ml-auto cursor-pointer rounded border border-edge px-1.5 py-px text-[11px] font-semibold text-ink-2 hover:text-ink"
              >
                📈 Chart
              </button>
              <TradeChip
                code={s.code}
                source="strategy"
                strategyId="bullish_force_strike"
                timeframe={timeframe}
                lastPrice={s.last_close ?? null}
                plan={
                  s.match
                    ? { long: true, entry: s.match.close, stop: s.match.strike_low, target: s.match.target ?? null }
                    : undefined
                }
              />
              <TrackButton
                code={s.code}
                timeframe={timeframe}
                contextKey={contextKey}
                anchor={
                  s.mother_date && s.mother_low != null
                    ? { mother_date: s.mother_date, mother_low: s.mother_low }
                    : undefined
                }
              />
            </div>
            <p className="mt-1 text-xs leading-snug text-ink-muted">{s.note}</p>
          </li>
        )
      })}
    </ul>
  )
}

// ---- funnel panel ------------------------------------------------------------

export function ForceStrikeFunnel({ account }: { account: Account }) {
  // The scan runs in a module-level store (lib/funnelStore) so it keeps going in
  // the background when the user navigates away — this component only subscribes
  // and renders. A toast fires on completion, even from another page.
  const f = useFunnel()
  const { stage, baseCount, ctxCount, codes, setups, offset, exhausted, error } = f
  // More to scan if loaded codes are unscanned, or the screener has more pages
  // (a context bigger than 200 is paged in on demand). Total = the context count.
  const totalToScan = ctxCount ?? codes.length
  const moreToScan = offset < codes.length || !exhausted
  const nextN = Math.max(1, Math.min(SCAN_PAGE, totalToScan - offset))
  const ctxKey = (f.ctxKey in FS_CONTEXTS ? f.ctxKey : 't20') as keyof typeof FS_CONTEXTS
  const timeframe = f.timeframe
  const [chart, setChart] = useState<ChartTarget | null>(null)

  const ctx = FS_CONTEXTS[ctxKey]
  const busy = stage === 'base' || stage === 'context' || stage === 'scan'

  const setCtxKey = (k: keyof typeof FS_CONTEXTS) => setFunnelConfig({ ctxKey: k })
  const setTimeframe = (tf: 'DAY' | 'WEEK') => setFunnelConfig({ timeframe: tf })

  const run = () =>
    runFunnel({
      ctxKey,
      timeframe,
      ctxLabel: ctx.label,
      baseFilters: FS_BASE,
      ctxFilters: ctx.filters,
      only: ctx.only,
    })
  const scanMore = () => scanMoreFunnel()

  const confirm = useConfirm()
  // Re-running discards the current setups and re-scans from the top of the
  // list (new tickers download again), so confirm before throwing away a scan.
  const reRun = async () => {
    if (
      await confirm({
        title: 'Re-run the funnel?',
        message:
          'Restarts from the base screen and re-scans from the top, discarding the current results. Uncached tickers download candles again.',
        confirmLabel: 'Re-run',
        cancelLabel: 'Cancel',
      })
    )
      run()
  }

  const stepState = (s: FunnelStage[], done: FunnelStage[]): 'idle' | 'running' | 'done' =>
    s.includes(stage) ? 'running' : done.includes(stage) ? 'done' : 'idle'

  return (
    <div className="rounded-xl border-2 border-[rgba(139,92,246,0.55)] bg-[rgba(139,92,246,0.08)] p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="mr-1 flex items-center gap-2">
          <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-[rgba(139,92,246,0.22)] text-base">
            🔎
          </span>
          <div>
            <h3 className="text-base font-semibold text-ink">Screening Funnel</h3>
            <p className="text-xs text-ink-muted">Automatic pipeline — base screen → context → live setups</p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
        <SearchableSelect
          value={ctxKey}
          onChange={(v) => setCtxKey(v as keyof typeof FS_CONTEXTS)}
          searchable={false}
          options={Object.entries(FS_CONTEXTS).map(([k, c]) => ({ value: k, label: c.label }))}
          buttonClassName="w-48 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
          menuWidth="min-w-full w-56"
        />
        <SearchableSelect
          value={timeframe}
          onChange={(v) => setTimeframe(v as 'DAY' | 'WEEK')}
          searchable={false}
          options={[
            { value: 'DAY', label: 'Daily bars' },
            { value: 'WEEK', label: 'Weekly bars' },
          ]}
          buttonClassName="w-32 rounded-lg border border-hairline bg-page px-2 py-1 text-sm"
        />
        {stage === 'done' && moreToScan ? (
          // Ran already, more candidates left: the primary button CONTINUES the
          // scan (easy to page down the list), with Re-run to start over.
          <>
            <button
              type="button"
              onClick={scanMore}
              disabled={busy}
              className="cursor-pointer rounded-lg bg-[#8b5cf6] px-4 py-1.5 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? 'Scanning…' : `Scan next ${nextN}`}
            </button>
            <button
              type="button"
              onClick={reRun}
              disabled={busy}
              title="Restart the funnel from the base screen"
              className="cursor-pointer rounded-lg border border-[rgba(139,92,246,0.55)] px-3 py-1.5 text-sm font-semibold text-[#8b5cf6] hover:bg-[rgba(139,92,246,0.12)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ↻ Re-run
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={stage === 'done' ? reRun : run}
            disabled={busy}
            className="cursor-pointer rounded-lg bg-[#8b5cf6] px-4 py-1.5 text-sm font-bold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy
              ? stage === 'scan'
                ? 'Scanning…'
                : 'Running…'
              : stage === 'done'
                ? '↻ Re-run funnel'
                : 'Run funnel'}
          </button>
        )}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <Step
          n={1}
          title="Base Swing Screen"
          sub="Price ≥ $10 · Mcap ≥ $2B · ≥ $50M traded/day"
          help="Starts from the whole US universe and keeps liquid, mid-to-large-cap names: ≥ $10, market cap ≥ $2B, and ≥ $50M changing hands a day (20-day average) with at least 300k shares. Liquidity is measured in DOLLARS, so a $1,000 stock trading 800k shares a day ($800M) counts as liquid — a share count alone used to drop leaders like MSFT, META, LLY and COST. Runs server-side, so it returns a count in one pass."
          state={stepState(['base'], ['context', 'scan', 'done'])}
          count={baseCount}
        />
        <span className="hidden self-center text-ink-muted sm:block">→</span>
        <Step
          n={2}
          title={`Context: ${ctx.label}`}
          sub={ctx.sub}
          help={`Re-checks each survivor against the chosen market context on ${timeframe === 'WEEK' ? 'weekly' : 'daily'} bars, dropping names whose backdrop doesn't fit the setup. Narrows the base pool to only the right conditions before the heavy bar-by-bar scan.`}
          state={stepState(['context'], ['scan', 'done'])}
          count={ctxCount}
        />
        <span className="hidden self-center text-ink-muted sm:block">→</span>
        <Step
          n={3}
          title="Actionable Chances"
          sub="Fresh trigger (≤2 bars) or armed / watching coil — stale & failed dropped"
          help="Runs the Force Strike detector bar-by-bar over the remaining names and keeps only live setups — a fresh trigger (≤2 bars old) or an armed / watching coil. Stale, failed and expired formations are dropped. Scanned in batches; use “Scan more” to continue down the list."
          state={stepState(['scan'], ['done'])}
          count={stage === 'done' || setups.length > 0 ? setups.length : null}
        />
      </div>

      {error && <ErrorNote className="mt-2">{error}</ErrorNote>}

      {(stage === 'done' || setups.length > 0) && (
        <div className="mt-4 space-y-3 border-t border-hairline pt-3">
          <SetupList
            setups={setups}
            account={account}
            timeframe={timeframe}
            contextKey={ctxKey}
            onChart={(s) =>
              setChart({ code: s.code, match: s.match ?? undefined, setup: s, timeframe })
            }
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {codes.length > 0 && (
              <span className="text-xs font-semibold text-ink-2">
                {moreToScan
                  ? `${offset}/${totalToScan} scanned — “Scan next ${nextN}” above to continue`
                  : `All ${offset} candidates scanned`}
              </span>
            )}
            <Hint className="text-xs">
              First-time scans download candles (~4 s per new stock, then cached forever —
              repeat runs are instant). Click 📈 Chart for the annotated formation.
            </Hint>
          </div>
        </div>
      )}

      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
