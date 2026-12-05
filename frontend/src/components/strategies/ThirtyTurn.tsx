import { useRef, useState } from 'react'
import { getWatchlists, runScreener, scanThirtyTurn } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { usePersistentState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, ScreenerFilter, ScreenerSpec, ThirtyTurnMatch, Timeframe } from '../../types'
import { TradeChip } from '../orders/TradeChip'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { WatchlistButton } from '../ui/WatchlistButton'
import { HistoryQuotaChip } from './Bounce'
import { Step, StrategyChartModal, TrackButton, type ChartTarget } from './ForceStrike'
import { GoLink } from '../ui/GoLink'

/* Thirty Turn discovery — moomoo's server-side screen narrows the US market to
 * uptrending names 5-50% under their high (no history quota), then the detector
 * reads each one's daily bars for a Turn-Up Day off EMA30 in the last 3 bars.
 * Cached bars are free; downloading a new name costs one history-quota slot,
 * so that is opt-in. */

const SCAN_PAGE = 30
/** The Thirty Turn pre-screen (mirrors THIRTY_TURN_FILTERS in strategy_defs.py). */
export const THIRTY_TURN_SCREEN: ScreenerFilter[] = [
  { family: 'simple', field: 'CUR_PRICE', min: 3 },
  { family: 'simple', field: 'MARKET_VAL', min: 300_000_000 },
  { family: 'simple', field: 'TURNOVER', min: 10_000_000 * 20, days: 20 },
  { family: 'indicator', field1: 'EMA20', field2: 'EMA60', relation: 'MORE', ktype: 'K_DAY' },
  { family: 'indicator', field1: 'EMA60', field2: 'EMA120', relation: 'MORE', ktype: 'K_DAY' },
  { family: 'simple', field: 'CUR_PRICE_TO_HIGHEST52_WEEKS_RATIO', min: -50, max: -5 },
]
const CONTEXT_LABEL: Record<string, string> = {
  VOLATILE: 'Volatile (ATR ≥ 4%)',
  NEAR_EMA20: 'Near EMA20',
  MOMENTUM: '+10% in 60d',
  QUIET_VOL: 'Quiet volume',
}
const px = (v: number) => (v >= 100 ? v.toFixed(2) : v >= 10 ? v.toFixed(2) : v.toFixed(3))

type Stage = 'idle' | 'screen' | 'scan' | 'done'

function MatchCard({ m, account, onChart }: { m: ThirtyTurnMatch; account: Account; onChart: () => void }) {
  return (
    <li className="ui-lift rounded-lg border border-hairline bg-page/40 px-3 py-2 hover:border-edge">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <a href={stockHref(m.code, account)} className="text-sm font-semibold text-ink ticker-link">
            {displayCode(m.code)}
          </a>
          <WatchlistButton code={m.code} variant="icon" />
          <span
            className={`rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide ${
              m.valid ? 'bg-up/15 text-up' : 'bg-warn/15 text-warn'
            }`}
            title={m.valid ? 'Setup + a volatile name (ATR ≥ 4%)' : 'Setup only — ATR under 4% (his wins came from volatile names)'}
          >
            {m.valid ? 'Valid' : 'Not volatile'}
          </span>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          {/* Follow this exact signal on the Signals page: stop, 2R, outcome. */}
          <TrackButton code={m.code} timeframe={m.timeframe as Timeframe} strategyId="thirty_turn" anchorSignalDate={m.signal_date} />
          <TradeChip
            code={m.code}
            source="strategy"
            strategyId="thirty_turn"
            timeframe={m.timeframe}
            plan={{ long: true, entry: m.entry, stop: m.stop, target: m.target }}
          />
          <button
            type="button"
            onClick={onChart}
            title="Chart with the plan"
            className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-xs text-ink-2 hover:text-ink"
          >
            📈
          </button>
        </span>
      </div>
      <p className="mt-1 text-[11px] text-ink-2">
        Turned up <span className="font-medium text-ink">{m.signal_date}</span>
        <span className="text-ink-muted"> · tested EMA30 {m.touch_date} · {m.off_high_pct}% under the high</span>
      </p>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
        <span><span className="text-ink-muted">Entry</span> <span className="font-semibold text-ink">{px(m.entry)}</span></span>
        <span><span className="text-ink-muted">Stop</span> <span className="font-semibold text-down">{px(m.stop)}</span></span>
        <span><span className="text-ink-muted">Risk</span> <span className="font-semibold text-ink">{m.risk_pct}%</span></span>
        <span><span className="text-ink-muted">2R</span> <span className="font-semibold text-up">{px(m.target)}</span></span>
        <span><span className="text-ink-muted">ATR</span> <span className="font-semibold text-ink">{m.atr_pct.toFixed(1)}%</span></span>
      </div>
      {m.contexts.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {m.contexts.map((c) => (
            <span
              key={c}
              className={`rounded-full border px-1.5 py-px text-[10px] font-medium ${
                c === 'VOLATILE' ? 'border-up/40 bg-up/10 text-up' : 'border-hairline bg-surface text-ink-2'
              }`}
            >
              {CONTEXT_LABEL[c] ?? c}
            </span>
          ))}
        </div>
      )}
    </li>
  )
}

export function ThirtyTurnFunnel({ account, spec }: { account: Account; spec: ScreenerSpec | null }) {
  const [stage, setStage] = useState<Stage>('idle')
  const [timeframe, setTimeframe] = usePersistentState<'DAY' | 'WEEK'>('tt.timeframe', 'DAY')
  const [download, setDownload] = usePersistentState('tt.download', false)
  const [validOnly, setValidOnly] = usePersistentState('tt.validOnly', false)
  const [screened, setScreened] = useState<number | null>(null)
  const [scanned, setScanned] = useState(0)
  const [total, setTotal] = useState(0)
  const [matches, setMatches] = useState<ThirtyTurnMatch[]>([])
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<ChartTarget | null>(null)
  const stop = useRef(false)
  const busy = stage === 'screen' || stage === 'scan'

  const scanCodes = async (codes: string[]) => {
    setStage('scan')
    setTotal(codes.length)
    setScanned(0)
    setMatches([])
    stop.current = false
    const got: ThirtyTurnMatch[] = []
    for (let i = 0; i < codes.length; i += SCAN_PAGE) {
      if (stop.current) break
      const page = codes.slice(i, i + SCAN_PAGE)
      try {
        got.push(...(await scanThirtyTurn(page, timeframe, !download)))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        break
      }
      setScanned(Math.min(codes.length, i + page.length))
      setMatches([...got].sort((a, b) => Number(b.valid) - Number(a.valid) || b.signal_date.localeCompare(a.signal_date)))
    }
    setStage('done')
  }

  const runFunnel = async () => {
    if (!spec) return
    setError(null)
    setStage('screen')
    try {
      const res = await runScreener(spec)
      setScreened(res.all_count)
      await scanCodes(res.rows.map((r) => r.code))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStage('idle')
    }
  }

  const runWatchlists = async () => {
    setError(null)
    setScreened(null)
    try {
      const groups = await getWatchlists()
      const codes = [...new Set(groups.flatMap((g) => g.items.map((it) => it.code)).filter((c) => c.startsWith('US.')))]
      await scanCodes(codes)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStage('idle')
    }
  }

  const shown = validOnly ? matches.filter((m) => m.valid) : matches
  const pill = (on: boolean) =>
    `inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
      on ? 'border-up/50 bg-up/10 text-up' : 'border-edge text-ink-muted hover:text-ink-2'
    }`

  return (
    <div className="rounded-xl border-2 border-[rgba(194,100,212,0.5)] bg-[rgba(194,100,212,0.07)] p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="mr-1 flex items-center gap-2">
          <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-[rgba(194,100,212,0.22)] text-base">
            🔎
          </span>
          <div>
            <h3 className="text-base font-semibold text-ink">Screening Funnel</h3>
            <p className="text-xs text-ink-muted">moomoo screen → Turn-Up Days off EMA30 in the last 3 bars</p>
          </div>
        </div>
        <HistoryQuotaChip />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-hairline bg-page/40 p-0.5 text-[12px] font-semibold">
            {(['DAY', 'WEEK'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                disabled={busy}
                onClick={() => setTimeframe(tf)}
                className={`rounded-md px-2.5 py-0.5 transition ${timeframe === tf ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'}`}
              >
                {tf === 'DAY' ? 'Daily' : 'Weekly'}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={download}
            disabled={busy}
            onClick={() => setDownload(!download)}
            title="Off: only names whose bars are already saved are scanned (free). On: download the rest — one history-quota slot per new stock."
            className={pill(download)}
          >
            {download ? '⬇ Download Missing' : '⬇ Cached Only'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Step
          n={1}
          title="Screen"
          sub="EMA20 > 60 > 120 · 5–50% under the high · $3+ · $300M+ · $10M/day"
          state={stage === 'screen' ? 'running' : screened != null ? 'done' : 'idle'}
          count={screened}
        />
        <Step
          n={2}
          title="Scan Bars"
          sub={download ? 'saved bars + downloads (quota)' : 'saved bars only (free)'}
          state={stage === 'scan' ? 'running' : stage === 'done' ? 'done' : 'idle'}
          count={total ? scanned : null}
        />
        <Step
          n={3}
          title="Turn-Up Days"
          sub="stack + EMA30 test + close over the prior high"
          state={stage === 'done' ? 'done' : stage === 'scan' ? 'running' : 'idle'}
          count={stage === 'idle' ? null : matches.length}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !spec}
          onClick={runFunnel}
          className="cursor-pointer rounded-lg bg-[#c264d4] px-4 py-1.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          {stage === 'screen' ? 'Screening…' : stage === 'scan' ? `Scanning ${scanned}/${total}…` : stage === 'done' ? 'Re-run Funnel' : 'Run Funnel'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={runWatchlists}
          title="Scan every US name in your moomoo watchlists instead of the screen"
          className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          Scan My Watchlists
        </button>
        {busy && stage === 'scan' && (
          <button type="button" onClick={() => (stop.current = true)} className="cursor-pointer text-xs text-ink-muted hover:text-down">
            Stop
          </button>
        )}
        <button type="button" role="switch" aria-checked={validOnly} onClick={() => setValidOnly(!validOnly)} className={`ml-auto ${pill(validOnly)}`}>
          Valid Only
        </button>
      </div>
      {error && <ErrorNote className="mt-2">{error}</ErrorNote>}

      {stage !== 'idle' && (
        <div className="mt-3 max-h-[32rem] overflow-y-auto pr-1">
          {shown.length === 0 ? (
            <p className="text-sm text-ink-muted">
              {busy ? 'Scanning…' : `No Turn-Up Day in the last 3 bars${download ? '' : ' among the names with saved bars — try Download Missing'}.`}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
              {shown.map((m) => (
                <MatchCard
                  key={`${m.code}-${m.signal_date}`}
                  m={m}
                  account={account}
                  onChart={() =>
                    setChart({ code: m.code, timeframe: m.timeframe as Timeframe, tt: m })
                  }
                />
              ))}
            </ul>
          )}
        </div>
      )}
      <Hint className="mt-3 text-[11px]">
        A signal is a plan, not a fill: enter near the Turn-Up close, stop under the pullback low. Measured best exit: breakeven at +1R, then
        trail 1R on closes with no fixed target.
      </Hint>
      <StrategyChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

/* The measured case for the strategy — the 2026-10-13 study (docs/STRATEGIES.md
 * §6): 77 cached US names, signals 2021-06 → 2026-10, daily, long only. Static
 * numbers with their date; the live measured board above grows with every run. */
const STUDY: [string, number, number, number, number][] = [
  // label, trades, win %, avg R, profit factor
  ['No target · trail 1R on closes (default)', 352, 40, 0.33, 1.65],
  ['Half at 2R · trail a close under EMA30', 342, 32, 0.24, 1.49],
  ['Half at 2R · trail 1R on closes (his way)', 351, 33, 0.21, 1.42],
  ['Full exit at 2R', 351, 33, 0.12, 1.22],
]
const YEARS: [string, number, number][] = [
  ['2021', 31, 0.23],
  ['2022', 16, -0.48],
  ['2023', 42, 0.23],
  ['2024', 67, 0.53],
  ['2025', 97, 0.27],
  ['2026', 99, 0.46],
]

export function ThirtyTurnEvidence() {
  const maxAbs = Math.max(...YEARS.map(([, , r]) => Math.abs(r)))
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-hairline bg-page/40 p-4">
        <p className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-2">Backtest Study · Exits Compared</p>
        <p className="mb-2 text-[11px] text-ink-muted">
          93 US names with saved history · daily · 2021-06 → 2026-10 · valid (volatile) signals · measured 2026-10-14
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px] tabular-nums">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                <th className="py-1 text-left font-semibold">Exit</th>
                <th className="py-1 pl-3 text-right font-semibold">Trades</th>
                <th className="py-1 pl-3 text-right font-semibold">Win</th>
                <th className="py-1 pl-3 text-right font-semibold">Avg R</th>
                <th className="py-1 pl-3 text-right font-semibold">PF</th>
              </tr>
            </thead>
            <tbody>
              {STUDY.map(([l, n, w, r, pf], i) => (
                <tr key={l} className={`border-t border-hairline ${i === 0 ? 'text-ink' : 'text-ink-2'}`}>
                  <td className="py-1.5 pr-2">
                    {i === 0 ? '★ ' : ''}
                    {l}
                  </td>
                  <td className="py-1.5 pl-3 text-right">{n}</td>
                  <td className="py-1.5 pl-3 text-right">{w}%</td>
                  <td className={`py-1.5 pl-3 text-right font-semibold ${r > 0 ? 'text-up' : 'text-down'}`}>
                    {r > 0 ? '+' : ''}
                    {r.toFixed(2)}
                  </td>
                  <td className="py-1.5 pl-3 text-right">{pf.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] leading-snug text-ink-muted">
          The winners carry it: the median trade loses a little (−0.14R) while the best run 8–10R; average hold 9 days. The ATR ≥ 4% gate
          earns its place (+0.33R vs +0.25R without). Both halves pay (2021-23 +0.11R, 2024-26 +0.41R). A SPY-above-200-EMA filter adds
          almost nothing (+0.34R) — the stock&apos;s own stack already does that job.
        </p>
      </div>
      <div className="rounded-xl border border-hairline bg-page/40 p-4">
        <p className="mb-1 text-[12px] font-semibold uppercase tracking-wider text-ink-2">Year by Year · Avg R per Trade</p>
        <p className="mb-3 text-[11px] text-ink-muted">Default exit — profitable in 5 of 6 years; the 2022 bear market is the hole</p>
        <div className="space-y-1.5">
          {YEARS.map(([y, n, r]) => (
            <div key={y} className="flex items-center gap-2 text-[12px] tabular-nums">
              <span className="w-9 text-ink-muted">{y}</span>
              <div className="relative h-3 flex-1 rounded-full bg-edge/40">
                <span className="absolute top-0 h-3 w-px bg-ink-muted/50" style={{ left: '50%' }} />
                <span
                  className={`absolute top-0 h-3 rounded-full ${r >= 0 ? 'bg-gradient-to-r from-up/50 to-up' : 'bg-gradient-to-l from-down/50 to-down'}`}
                  style={r >= 0 ? { left: '50%', width: `${(r / maxAbs) * 50}%` } : { right: '50%', width: `${(-r / maxAbs) * 50}%` }}
                />
              </div>
              <span className={`w-12 text-right font-semibold ${r >= 0 ? 'text-up' : 'text-down'}`}>
                {r > 0 ? '+' : ''}
                {r.toFixed(2)}
              </span>
              <span className="w-10 text-right text-ink-muted">{n}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-snug text-ink-muted">
          On Mentor&apos;s own names the rules make +0.16R a trade (176 trades) — while he himself won 57% at +17% average: his timing and
          theme picks add what the rules can&apos;t.{' '}
          <GoLink href="#/insight">See His Record</GoLink>
        </p>
      </div>
    </div>
  )
}
