import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PageIcon } from '../ui/PageIcon'
import {
  getBacktestStatTimeframes,
  getBacktestStatsByStrategy,
  getEmaRankings,
  getSavedBacktests,
  getStrategies,
  getTopStrategyStocks,
  getWatchlists,
  resetBacktestStats,
  scanStrategyLive,
} from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useSignalSummaries } from '../../hooks/useSignalSummaries'
import { useCardOpen } from '../../hooks/useCardOpen'
import { usePolling } from '../../hooks/usePolling'
import { useScrollMemory } from '../../hooks/useScrollMemory'
import { ErrorNote } from '../ui/ErrorNote'
import { displayCode, withMarket } from '../../lib/format'
import type {
  Account,
  BacktestStatByStrategy,
  EmaRankingTf,
  SavedBacktest,
  StrategyDef,
} from '../../types'
import { BounceDiagram, BounceFunnel, BounceScanner, isBounceStrategy } from '../strategies/Bounce'
import { ForceStrikeFunnel } from '../strategies/ForceStrike'
import { ExeBarIcon, ForceStrikeDiagram } from '../strategies/ForceStrikeDiagram'
import { BreakoutDiagram } from '../strategies/BreakoutDiagram'
import { ThirtyTurnDiagram } from '../strategies/ThirtyTurnDiagram'
import { ThirtyTurnEvidence, ThirtyTurnFunnel } from '../strategies/ThirtyTurn'
import { SkeletonBar } from '../ui/Skeleton'
import { Hint } from '../ui/Hint'
import { useConfirm } from '../ui/ConfirmDialog'
import { useSortBy } from '../../hooks/useSortBy'
import { SortTh } from '../ui/SortTh'
import { Collapse, ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'
import { BounceSwitch } from '../strategies/BounceSwitch'
import { BOUNCE_IDS, DEFAULT_BOUNCE, strategyOn, useStrategyToggles } from '../../lib/strategyToggle'

const TF_SHORT: Record<string, string> = { '15m': '15m', '30m': '30m', '60m': '1h', DAY: 'D', WEEK: 'W' }

// ---- strategy families -------------------------------------------------------
// Every strategy belongs to a family so the page groups the three Bounce
// variants (and any future siblings) under one heading instead of a flat list.
// Each family also carries a curated set of tickers that FIT the strategy's
// profile — grounded in 2026 swing / momentum / breakout research (see recNote)
// — so a user has somewhere to start before running a backtest.
type Family = {
  key: string
  name: string
  blurb: string
  accent: string
  ids: string[]
  // The strategy id whose recent-setup scan surfaces "live" recommended tickers.
  scanId: string
  // The id(s) whose measured win-rate ranks the proven-name fallback tier (a
  // whole family, e.g. all three Bounce variants, pooled).
  statIds: string[]
  recommend: string[]
  recNote: string
}

const FAMILIES: Family[] = [
  {
    key: 'force_strike',
    name: 'Force Strike',
    blurb: 'Bear-trap reversal of an inside-bar range, taken in an uptrend retracement.',
    accent: '#fab219',
    ids: ['bullish_force_strike'],
    scanId: 'bullish_force_strike',
    statIds: ['bullish_force_strike'],
    recommend: ['NVDA', 'MSFT', 'AAPL', 'AMZN', 'META', 'AVGO', 'COST', 'AMD'],
    recNote:
      'Liquid uptrends that retrace cleanly into their 20/50/100/150 SMAs — where the false-break reversal reads clearest. Verify each with a backtest.',
  },
  {
    key: 'bounce',
    name: 'Bounce family',
    blurb: 'Buy the pullback as price bounces off a rising EMA. Three variants; one is on at a time.',
    accent: '#199e70',
    // Only the ONE variant switched on (lib/strategyToggle) — read live, so the
    // page, its funnel and its recommendations follow the switch.
    get ids() {
      return BOUNCE_IDS.filter((i) => strategyOn(i))
    },
    get scanId() {
      return BOUNCE_IDS.find((i) => strategyOn(i)) ?? DEFAULT_BOUNCE
    },
    get statIds() {
      return BOUNCE_IDS.filter((i) => strategyOn(i))
    },
    recommend: ['NVDA', 'MSFT', 'AMD', 'META', 'AMZN', 'AVGO', 'TSLA', 'GOOGL', 'NFLX', 'COST'],
    recNote:
      'Liquid, trend-respecting momentum names that pull back to rising EMAs — the 2026 swing-trading shortlists (AAPL, NVDA, TSLA, AMZN, MSFT, AMD, META) plus momentum screens (AVGO, COST, GLW). Verify with a backtest.',
  },
  {
    key: 'breakout',
    name: 'Breakout From Base',
    blurb: 'Buy the close above a long flat-top base while still near the 20 EMA.',
    accent: '#3987e5',
    ids: ['breakout_from_base'],
    scanId: 'breakout_from_base',
    statIds: ['breakout_from_base'],
    recommend: ['PLTR', 'ARM', 'RDDT', 'PINS', 'HUBS', 'ANET', 'AVGO', 'NVDA'],
    recNote:
      'Names that base then break out on volume — 2026 breakout/momentum screens (RDDT, PINS, HUBS, TTD) plus high-momentum leaders. Verify with a backtest.',
  },
  {
    key: 'thirty_turn',
    name: 'Thirty Turn',
    blurb: "Mentor's playbook: buy the first turn-up day after an uptrend pulls back to its EMA30.",
    accent: '#c264d4',
    ids: ['thirty_turn'],
    scanId: 'thirty_turn',
    statIds: ['thirty_turn'],
    recommend: ['RKLB', 'OKLO', 'NNE', 'IONQ', 'RDDT', 'ONDS', 'MSTR', 'U', 'TSLA', 'PLTR'],
    recNote:
      'Volatile, trending names of the kind Mentor trades — nuclear, space, quantum, AI — taken from his own disclosed trades. Verify each with a backtest.',
  },
]
const familyOf = (id: string) => FAMILIES.find((f) => f.ids.includes(id))

function Chip({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'up' | 'warn' }) {
  const cls =
    tone === 'up'
      ? 'border-up/40 text-up'
      : tone === 'warn'
        ? 'border-warn/40 text-warn'
        : 'border-edge text-ink-muted'
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${cls}`}>
      {label}
    </span>
  )
}

const ROADMAP: [string, string][] = [
  ['backtest', 'Backtest'],
  ['signals', 'Live signals'],
  ['paper_exec', 'Paper execution'],
]

/** Accent-barred section panel. */
function Panel({
  title,
  accent,
  children,
}: {
  title: string
  accent: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-hairline bg-page/40 p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-3 w-1 rounded-full" style={{ backgroundColor: accent }} />
        <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">{title}</p>
      </div>
      {children}
    </div>
  )
}

// Colour a line's LEAD label by the trading term it names — checked entry-first
// so "buy-stop" / "stop-limit" read as entry actions, not stops. A label that
// isn't a trading term is just bolded (still the line's main point).
function labelColor(label: string): string {
  const l = label.toLowerCase()
  if (/\bentry\b|buy[- ]?stop|sell[- ]?stop|stop-limit/.test(l)) return 'text-warn'
  if (/\bstop\b|\bsl1\b|\bsl2\b/.test(l)) return 'text-down'
  if (/\btarget\b|take[- ]?profit/.test(l)) return 'text-up'
  if (/break[- ]?even/.test(l)) return 'text-warn'
  if (/^\d+(?:\.\d+)?r\b/.test(l)) return 'text-ink'
  return ''
}

// Highlight only the LEAD point of a line — the label before the first ':' or
// ' — ' (kept short), or a key term the line opens with — never every keyword,
// so the emphasis lands on the one thing each line is about.
function hl(text: string): ReactNode {
  let label = ''
  const d = text.match(/^(.{2,30}?)(?::| — | – )/)
  if (d) label = d[1]
  else {
    const t = text.match(
      /^(buy[- ]?stop(?:-limit)?|sell stop|stop-limit|entry|stop loss(?: \d)?|stop|target|break[- ]?even|\d+(?:\.\d+)?R)\b/i,
    )
    if (t) label = t[1]
  }
  if (!label) return text
  return (
    <>
      <span className={`font-semibold ${labelColor(label)}`}>{label}</span>
      {text.slice(label.length)}
    </>
  )
}

function NumberedSteps({ items, highlight = false }: { items: string[]; highlight?: boolean }) {
  return (
    <ol className="space-y-2.5">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-edge text-[12px] font-bold text-ink-2">
            {i + 1}
          </span>
          <span className="text-sm leading-snug text-ink-2">{highlight ? hl(it) : it}</span>
        </li>
      ))}
    </ol>
  )
}

function BulletList({
  items,
  marker = 'bg-edge',
  highlight = false,
}: {
  items: string[]
  marker?: string
  highlight?: boolean
}) {
  return (
    <ul className="space-y-1.5 text-sm text-ink-2">
      {items.map((it, i) => (
        <li key={i} className="flex gap-2">
          <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${marker}`} />
          <span className="leading-snug">{highlight ? hl(it) : it}</span>
        </li>
      ))}
    </ul>
  )
}

/** How the backtest sizes trades and places the stop — applies to every
 *  strategy, so it's documented once here (mirrors the backtest's controls). */
function RiskSizingPanel() {
  return (
    <Panel title="Risk & Position Sizing (backtest)" accent="#898781">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Risk model
          </p>
          <BulletList
            highlight
            items={[
              'Fixed notional $ — deploy a set dollar amount per trade; the $ risk floats with the stop distance (the classic model).',
              'Fixed risk $ — size the position so a full stop loses exactly your chosen $ (= 1R); a 2R target then wins 2× that. Account size becomes only the return-% base.',
            ]}
          />
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Stop source
          </p>
          <BulletList
            highlight
            items={[
              "Strategy stop — the formation's own stop (reversal low / SL1–SL2, strike low, base).",
              'ATR stop — the stop sits N × ATR from the entry (e.g. 1.5× ATR), independent of the candle; R is measured from there.',
            ]}
          />
        </div>
      </div>
      <Hint className="mt-2">
        Set both in the backtest's Advanced panel — they're independent, so mix any risk model
        with either stop. A saved run is kept separately whenever any entry or exit rule differs.
      </Hint>
    </Panel>
  )
}

// A PIN's body may be bullish OR bearish (only the long lower tail + top-third
// close matter); Ice Cream / Mark Up must be a bullish (green) bar.
const EXE_COLOR_RULE: Record<'PIN' | 'ICE_CREAM' | 'MARK_UP', { label: string; cls: string }> = {
  PIN: { label: 'Bull or bear', cls: 'border-edge text-ink-muted' },
  ICE_CREAM: { label: 'Bullish only', cls: 'border-up/40 text-up' },
  MARK_UP: { label: 'Bullish only', cls: 'border-up/40 text-up' },
}

/** The 3 execution bars, each with a little candle glyph. */
function EntryTriggers({ items }: { items: string[] }) {
  const lead = items[0]
  const types = items.slice(1).map((line) => {
    const t: 'PIN' | 'ICE_CREAM' | 'MARK_UP' = /pin/i.test(line)
      ? 'PIN'
      : /ice/i.test(line)
        ? 'ICE_CREAM'
        : 'MARK_UP'
    // "PIN bar — closes in the top…" → name / description
    const [name, ...rest] = line.split(/ — |: /)
    return { t, name, desc: rest.join(' — ') }
  })
  return (
    <div>
      {lead && <Hint className="mb-2">{lead}</Hint>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {types.map((x) => {
          const rule = EXE_COLOR_RULE[x.t]
          return (
            <div key={x.t} className="flex gap-2 rounded-lg border border-hairline bg-surface p-2">
              <ExeBarIcon type={x.t} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-xs font-semibold text-ink">{x.name.replace(/^Bullish /, '')}</p>
                  <span
                    className={`rounded-full border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${rule.cls}`}
                    title={
                      x.t === 'PIN'
                        ? 'The PIN body may be bullish or bearish'
                        : 'Must be a bullish (green) bar'
                    }
                  >
                    {rule.label}
                  </span>
                </div>
                {x.desc && <p className="mt-0.5 text-[12px] leading-snug text-ink-muted">{x.desc}</p>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---- backtest-derived stats --------------------------------------------------

type Stat = {
  runs: number
  byWin: SavedBacktest
  byRoi: SavedBacktest
  avgWin: number | null
  avgRoi: number
}

/** Roll a strategy's saved backtests into the headline numbers a tile shows:
 *  the best win-rate ticker, the best-ROI ticker, and the averages. */
function statOf(saved: SavedBacktest[]): Stat | null {
  if (saved.length === 0) return null
  const byWin = [...saved].sort(
    (a, b) => (b.win_rate ?? -1) - (a.win_rate ?? -1) || b.trades - a.trades,
  )[0]
  const byRoi = [...saved].sort((a, b) => b.return_pct - a.return_pct)[0]
  const wins = saved.filter((r) => r.win_rate != null)
  const avgWin = wins.length
    ? wins.reduce((s, r) => s + (r.win_rate ?? 0), 0) / wins.length
    : null
  const avgRoi = saved.reduce((s, r) => s + r.return_pct, 0) / saved.length
  return { runs: saved.length, byWin, byRoi, avgWin, avgRoi }
}

function StatCell({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-hairline bg-page/50 px-2.5 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`text-[15px] font-bold tabular-nums ${tone ?? 'text-ink'}`}>{value}</p>
      {sub && <p className="text-[10px] text-ink-muted">{sub}</p>}
    </div>
  )
}

/** The backtest results strip — real numbers from the user's own saved runs. */
function StatStrip({ saved, account }: { saved: SavedBacktest[]; account: Account }) {
  const st = statOf(saved)
  if (!st)
    return (
      <div className="rounded-lg border border-dashed border-hairline bg-page/40 px-3 py-2.5 text-[11.5px] text-ink-muted">
        No saved backtests yet —{' '}
        <a href="#/backtest" className="text-ink-2 underline decoration-edge hover:text-ink">
          run one &amp; hit “Save results”
        </a>{' '}
        to see win rate and your best stock here.
      </div>
    )
  const winPct = st.byWin.win_rate != null ? `${(st.byWin.win_rate * 100).toFixed(0)}%` : '—'
  return (
    <>
      {/* Three stat cells at ~115px each on a phone is the "everything is
          compacted" case; 2-up wraps the third onto its own row instead.
          Matches the LedgerAnalytics tiles. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCell
          label="Best Win Rate"
          value={winPct}
          sub={`${displayCode(st.byWin.code)} · ${st.byWin.trades}t`}
          tone="text-up"
        />
        <div className="rounded-lg border border-hairline bg-page/50 px-2.5 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Top ROI stock</p>
          <a
            href={stockHref(st.byRoi.code, account)}
            className="text-[15px] font-bold ticker-link"
            onClick={(e) => e.stopPropagation()}
          >
            {displayCode(st.byRoi.code)}
          </a>
          <p className={`text-[10px] tabular-nums ${st.byRoi.return_pct >= 0 ? 'text-up' : 'text-down'}`}>
            {st.byRoi.return_pct >= 0 ? '+' : ''}
            {st.byRoi.return_pct.toFixed(0)}% ROI
          </p>
        </div>
        <StatCell
          label="Saved Runs"
          value={String(st.runs)}
          sub={st.avgWin != null ? `avg win ${(st.avgWin * 100).toFixed(0)}%` : `avg ROI ${st.avgRoi.toFixed(0)}%`}
        />
      </div>
      <Hint as="p" className="mt-1.5 text-[10px] leading-snug">
        From the backtests you chose to <span className="font-semibold text-ink-2">Save</span> for this
        strategy (curated, not every run). <span className="font-semibold text-ink-2">Best Win Rate</span>{' '}
        is the saved run with the highest win rate; <span className="font-semibold text-ink-2">Top ROI stock</span>{' '}
        the one with the highest return %; <span className="font-semibold text-ink-2">Saved Runs</span>{' '}
        how many you've saved, with their average.
      </Hint>
    </>
  )
}

const wrTone = (wr: number | null): string => {
  if (wr == null) return 'text-ink-muted'
  const p = wr * 100
  return p >= 55 ? 'text-up' : p >= 45 ? 'text-warn' : 'text-down'
}
const wrPct = (wr: number | null) => (wr == null ? '—' : `${(wr * 100).toFixed(0)}%`)

/** One side's measured win rate + the best stock for it. */
function MeasuredPill({ row, account }: { row: BacktestStatByStrategy; account: Account }) {
  const long = row.direction === 'LONG'
  return (
    <div className="flex-1 rounded-lg border border-hairline bg-page/50 px-2.5 py-2">
      <div className="flex items-center gap-1.5">
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${long ? 'bg-up/10 text-up' : 'bg-down/10 text-down'}`}>
          {row.direction}
        </span>
        <span className={`text-[15px] font-bold tabular-nums ${wrTone(row.win_rate)}`}>{wrPct(row.win_rate)}</span>
        <span className="text-[10px] text-ink-muted">· {row.trades}t</span>
      </div>
      {row.top_code ? (
        <p className="mt-1 text-[10px] text-ink-muted">
          top{' '}
          <a
            href={stockHref(row.top_code, account)}
            className="font-semibold text-ink-2 ticker-link"
            onClick={(e) => e.stopPropagation()}
          >
            {displayCode(row.top_code)}
          </a>{' '}
          <span className={wrTone(row.top_win_rate)}>{wrPct(row.top_win_rate)}</span>
          <span className="text-ink-muted"> · {row.top_trades}t</span>
        </p>
      ) : (
        <p className="mt-1 text-[10px] text-ink-muted">no stock past the sample gate yet</p>
      )}
    </div>
  )
}

const TF_NAME: Record<string, string> = { '15m': '15m', '30m': '30m', '60m': '1h', DAY: 'Daily', WEEK: 'Weekly' }

/** Measured win rate (from EVERY run, unbiased) for one strategy on ONE
 *  timeframe, long & short. */
function MeasuredStrip({
  rows,
  account,
  tf,
}: {
  rows: BacktestStatByStrategy[]
  account: Account
  tf: string
}) {
  const long = rows.find((r) => r.direction === 'LONG')
  const short = rows.find((r) => r.direction === 'SHORT')
  const tfLabel = TF_NAME[tf] ?? tf
  return (
    <div className="rounded-lg border border-hairline bg-page/40 px-3 py-2">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
        Measured Win Rate · every run · <span className="text-ink-2">{tfLabel}</span>
      </p>
      {long || short ? (
        <div className="flex flex-wrap gap-2">
          {long && <MeasuredPill row={long} account={account} />}
          {short && <MeasuredPill row={short} account={account} />}
        </div>
      ) : (
        <p className="text-[11px] text-ink-muted">
          No {tfLabel} runs recorded yet — pick another timeframe, or run a {tfLabel} backtest.
        </p>
      )}
      <Hint as="p" className="mt-1.5 text-[10px] leading-snug">
        Auto-recorded from <span className="font-semibold text-ink-2">every</span> backtest you run on
        this strategy (unbiased — not just saved ones), for <span className="font-semibold text-ink-2">{tfLabel}</span>{' '}
        only, split long / short. <span className="font-semibold text-ink-2">top</span> is the
        best-win-rate stock that's cleared the minimum-trades sample gate.
      </Hint>
    </div>
  )
}

// ---- live recommendations -----------------------------------------------------
// The recommended tickers are LIVE, not a frozen list: a family's card shows the
// names from its universe that are actually printing its setup right now (top),
// then fills with the best measured-win-rate names, then the curated shortlist —
// so it reflects the market today yet is never empty. Results are cached at module
// scope (short TTL) and shared across every card, so navigating back is instant
// and the scans don't re-run on each render.

const bareSym = (code: string) => code.replace(/^[A-Za-z]+\./, '').toUpperCase() // "US.NVDA" -> "NVDA"

type RecData = {
  live: Map<string, boolean> // symbol -> context-confirmed (valid) setup right now
  top: Map<string, number> // symbol -> measured win rate (0..1)
}
const REC_TTL = 10 * 60_000
const recCache = new Map<string, { at: number; data: RecData }>()
const recInflight = new Map<string, Promise<RecData>>()
let watchCodes: Promise<string[]> | null = null

const watchlistCodes = () =>
  (watchCodes ??= getWatchlists()
    .then((gs) => Array.from(new Set(gs.flatMap((g) => g.items.map((i) => i.code)))))
    .catch(() => []))

async function loadRecs(fam: Family): Promise<RecData> {
  const curated = fam.recommend.map(withMarket)
  const universe = Array.from(new Set([...curated, ...(await watchlistCodes())])).slice(0, 30)
  const [matches, top] = await Promise.all([
    scanStrategyLive(fam.scanId, universe, 'DAY').catch(() => []),
    getTopStrategyStocks(fam.statIds, { direction: 'LONG', limit: 8 }).catch(() => []),
  ])
  const live = new Map<string, boolean>()
  for (const m of matches) {
    const s = bareSym(m.code)
    if (!live.has(s) || m.valid) live.set(s, m.valid) // a confirmed hit wins over an unconfirmed dup
  }
  const topMap = new Map<string, number>()
  for (const t of top) if (t.win_rate != null) topMap.set(bareSym(t.code), t.win_rate)
  return { live, top: topMap }
}

function recsFor(fam: Family): Promise<RecData> {
  const hit = recCache.get(fam.key + fam.scanId)
  if (hit && Date.now() - hit.at < REC_TTL) return Promise.resolve(hit.data)
  let p = recInflight.get(fam.key + fam.scanId)
  if (!p) {
    p = loadRecs(fam).then((data) => {
      recCache.set(fam.key + fam.scanId, { at: Date.now(), data })
      recInflight.delete(fam.key + fam.scanId)
      return data
    })
    recInflight.set(fam.key + fam.scanId, p)
  }
  return p
}

function useLiveRecs(fam: Family, enabled: boolean): RecData | null {
  const fresh = recCache.get(fam.key + fam.scanId)
  const [data, setData] = useState<RecData | null>(
    fresh && Date.now() - fresh.at < REC_TTL ? fresh.data : null,
  )
  useEffect(() => {
    // Only scan when the card is actually open — firing all families' scans on
    // page load is what used to hammer the backend. A cached result still shows.
    if (!enabled) return
    let alive = true
    recsFor(fam).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [fam, enabled])
  return data
}

type RecChip = { sym: string; live?: 'valid' | 'weak'; win?: number }

const VERDICT_DOT: Record<string, string> = { READY: 'bg-up', WAIT: 'bg-[#3987e5]', CAUTION: 'bg-warn' }
const VERDICT_WORD: Record<string, string> = { READY: 'Ready', WAIT: 'Wait', CAUTION: 'Caution' }

/** Live recommended tickers: setups printing NOW first (green = confirmed,
 *  amber = forming), then best measured win-rate, then the curated shortlist. */
function Recommendations({
  fam,
  account,
  live = true,
}: {
  fam: Family
  account: Account
  live?: boolean
}) {
  const data = useLiveRecs(fam, live)
  const chips = useMemo<RecChip[]>(() => {
    const out: RecChip[] = []
    const seen = new Set<string>()
    const add = (sym: string, extra: Omit<RecChip, 'sym'>) => {
      const s = sym.toUpperCase()
      if (!seen.has(s)) {
        seen.add(s)
        out.push({ sym: s, ...extra })
      }
    }
    if (data) {
      // Live setups: context-confirmed first, then forming.
      for (const [s, valid] of [...data.live].sort((a, b) => Number(b[1]) - Number(a[1])))
        add(s, { live: valid ? 'valid' : 'weak' })
      // Proven names by measured win rate.
      for (const [s, wr] of [...data.top].sort((a, b) => b[1] - a[1])) add(s, { win: wr })
    }
    for (const sym of fam.recommend) add(sym, {}) // curated fill — also the pre-load view
    return out.slice(0, 12)
  }, [data, fam.recommend])

  const liveCount = chips.filter((c) => c.live).length
  // The live chips wear the Signal Summary verdict, so "live" means the same
  // thing here as on the stock page, Signals and the Dashboard.
  const sums = useSignalSummaries(chips.filter((c) => c.live).map((c) => withMarket(c.sym)))
  const verdictOf = (sym: string) => {
    const v = sums?.get(withMarket(sym))
    return v && v.verdict !== 'NO_SETUP' ? v : null
  }
  const readyCount = chips.filter((c) => c.live && verdictOf(c.sym)?.verdict === 'READY').length

  return (
    <div>
      <p className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
        <span aria-hidden>★</span> Recommended tickers
        {data == null ? (
          <span className="text-ink-muted/70 normal-case">
            {live ? '· scanning…' : '· open for live setups'}
          </span>
        ) : liveCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-up/15 px-1.5 py-px text-[9px] font-bold normal-case tracking-normal text-up">
            <span className="h-1.5 w-1.5 rounded-full bg-up" /> {liveCount} live now
            {readyCount > 0 && ` · ${readyCount} ready`}
          </span>
        ) : (
          <span className="text-ink-muted/70 normal-case">· none printing now</span>
        )}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <a
            key={c.sym}
            href={stockHref(withMarket(c.sym), account)}
            onClick={(e) => e.stopPropagation()}
            title={
              c.live && verdictOf(c.sym)
                ? `${c.sym} — ${VERDICT_WORD[verdictOf(c.sym)!.verdict]}: ${verdictOf(c.sym)!.headline}`
                : c.live === 'valid'
                ? `${c.sym} — setup printing NOW (context-confirmed)`
                : c.live === 'weak'
                  ? `${c.sym} — setup forming now (context unconfirmed)`
                  : c.win != null
                    ? `${c.sym} — ${Math.round(c.win * 100)}% measured win rate for this family`
                    : `${c.sym} — curated fit; open the stock page`
            }
            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
              c.live
                ? 'border-up/50 bg-up/10 text-ink hover:border-up'
                : 'border-edge bg-page text-ink-2 hover:border-ink-muted hover:text-ink'
            }`}
          >
            {c.live && (
              <span
                aria-hidden
                className={`h-1.5 w-1.5 rounded-full ${
                  verdictOf(c.sym)
                    ? VERDICT_DOT[verdictOf(c.sym)!.verdict]
                    : c.live === 'valid'
                      ? 'bg-up'
                      : 'bg-warn'
                }`}
              />
            )}
            {c.sym}
            {c.win != null && !c.live && (
              <span className="text-[9px] font-bold text-ink-muted">{Math.round(c.win * 100)}%</span>
            )}
          </a>
        ))}
      </div>
      <Hint as="p" className="mt-1 text-[10px] leading-snug text-ink-muted">
        <span className="text-up">● Ready</span> · <span className="text-[#3987e5]">● Wait</span> ·{' '}
        <span className="text-warn">● Caution</span> (the Signal Summary verdict) ·{' '}
        <span className="font-semibold text-ink-2">NN%</span> = measured win rate · the rest are
        curated fits. {fam.recNote}
      </Hint>
    </div>
  )
}

// The three Bounce variants share one detector; only these rows differ. The
// aggressive column is highlighted since it's the newest / most divergent.
const BOUNCE_DIFF: {
  dim: string
  bounce: string
  basic: string
  aggr: string
  key?: boolean // a defining difference — emphasise the aggressive cell
}[] = [
  {
    dim: 'Trend filter (EMA 18>50>100>200 stacked)',
    bounce: '✓ required',
    basic: '✕ none',
    aggr: '✕ none',
  },
  {
    dim: '18-EMA bounce needs its double-MACD gate',
    bounce: '✓ enforced',
    basic: '✕ off',
    aggr: '✕ off',
  },
  {
    dim: 'Entry',
    bounce: 'Buy-stop a few ¢ above the confirmation HIGH — fills on a later bar (or not at all)',
    basic: 'Buy-stop above the confirmation HIGH (same as Bounce)',
    aggr: 'At the CLOSE of the confirmation candle — no wait, lower & earlier',
    key: true,
  },
  {
    dim: 'Stop',
    bounce: 'SL1 confirm low, or SL2 reversal low if SL1 < 1 ATR',
    basic: 'SL1 / SL2 (same as Bounce)',
    aggr: 'Below the reversal (swing) low',
    key: true,
  },
  {
    dim: 'Signals',
    bounce: 'Fewest — trend-gated',
    basic: 'Many — any trend',
    aggr: 'Most — never skips a setup the buy-stop missed',
  },
  {
    dim: 'Best for',
    bounce: 'Strict trend-following',
    basic: 'More setups, any trend',
    aggr: 'Earlier, lower entry → tighter R:R (best PF/ROI in backtests)',
  },
]

/** Side-by-side of what actually differs across the three Bounce variants.
 *  Collapsed by default (it's reference, not something you read every visit);
 *  the choice persists across visits. */
function BounceCompare() {
  const [open, setOpen] = useCardOpen('strategies.bounceCompare.open', false)
  return (
    <div className="rounded-xl border border-hairline bg-page/40 p-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group flex w-full cursor-pointer items-center gap-2 text-left"
      >
        <span className="h-3 w-1 rounded-full" style={{ backgroundColor: '#199e70' }} />
        <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">
          How the three Bounce variants differ
        </span>
        <ExpandIcon open={open} className="ml-auto" />
      </button>
      {!open ? null : (
      <div className="mt-3">
      {/* A 4-column comparison can't shrink to a phone - the cells are
          sentences, not numbers - so below md each dimension becomes its own
          little card with the three variants stacked and labelled. Same data,
          read top-to-bottom instead of left-to-right. */}
      <ul className="space-y-2 md:hidden">
        {BOUNCE_DIFF.map((r, i) => (
          <li key={i} className="rounded-lg border border-hairline bg-surface/60 p-2.5">
            <p className="text-[12px] font-semibold text-ink-2">{r.dim}</p>
            <dl className="mt-1.5 space-y-1 text-[12px]">
              {([
                ['Bounce', r.bounce, false],
                ['Basic', r.basic, false],
                ['Aggressive', r.aggr, true],
              ] as const).map(([label, val, isAggr]) => (
                <div key={label} className="flex gap-2">
                  <dt className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-ink-muted">
                    {label}
                  </dt>
                  <dd
                    className={
                      isAggr && r.key
                        ? 'font-semibold text-[#199e70]'
                        : 'text-ink-muted'
                    }
                  >
                    {val}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[620px] text-left text-[12.5px]">
          <thead>
            <tr className="text-[11px] uppercase tracking-wider text-ink-muted">
              <th className="px-2 py-1.5 font-medium"> </th>
              <th className="px-2 py-1.5 font-semibold text-ink-2">Bounce</th>
              <th className="px-2 py-1.5 font-semibold text-ink-2">Basic</th>
              <th className="px-2 py-1.5 font-bold text-[#199e70]">Aggressive</th>
            </tr>
          </thead>
          <tbody>
            {BOUNCE_DIFF.map((r, i) => (
              <tr key={i} className="border-t border-hairline align-top">
                <td className="px-2 py-1.5 font-medium text-ink-2">{r.dim}</td>
                <td className="px-2 py-1.5 text-ink-muted">{r.bounce}</td>
                <td className="px-2 py-1.5 text-ink-muted">{r.basic}</td>
                <td
                  className={`px-2 py-1.5 ${
                    r.key ? 'rounded bg-[#199e70]/10 font-semibold text-[#199e70]' : 'text-ink-muted'
                  }`}
                >
                  {r.aggr}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-ink-muted">
        Same setup detector throughout — <span className="text-ink-2">Basic</span> drops Bounce's
        trend filter, and <span className="text-[#199e70]">Aggressive</span> keeps Basic's setup but
        enters at the confirmation close instead of a buy-stop above it (a lower, earlier fill so the
        2.5R target sits closer). In backtests Aggressive beat Basic on profit factor, ROI and
        drawdown at every target.
      </p>
      </div>
      )}
    </div>
  )
}

// ---- per-EMA ranking board ---------------------------------------------------
// Which EMA works best, per timeframe — pooled from ISOLATED per-EMA backtests
// (each EMA run alone, so it's judged on its own full bounce set, never
// undercounted by the priority attribution an all-EMA run does). avg R
// (expectancy) is the headline; win rate is secondary.
const EMA_ORDER = ['EMA18', 'EMA50', 'EMA100', 'EMA150', 'EMA200']
const emaShort = (e: string) => e.replace('EMA', 'E')
// A cell needs this many trades before it can be crowned the best EMA of its
// column — a thin 5-trade sample shouldn't win on a lucky avg R.
const EMA_BEST_MIN_TRADES = 10

const rTone = (r: number | null): string =>
  r == null ? 'text-ink-muted' : r > 0.001 ? 'text-up' : r < -0.001 ? 'text-down' : 'text-ink-2'

function EmaRankingPanel({ statIds }: { statIds: string[] }) {
  const [open, setOpen] = useCardOpen('strategies.emaRanking.open', true)
  const rankings = usePolling(() => getEmaRankings(statIds), 300_000)
  const tfs: EmaRankingTf[] = rankings.data ?? []

  const present = EMA_ORDER.filter((e) => tfs.some((tf) => tf.rows.some((r) => r.ema === e)))
  const cellOf = (tf: EmaRankingTf, ema: string) => tf.rows.find((r) => r.ema === ema) ?? null
  const bestByTf = new Map<string, string | null>(
    tfs.map((tf) => {
      const elig = tf.rows.filter((r) => r.trades >= EMA_BEST_MIN_TRADES && r.avg_r != null)
      const best = elig.reduce<(typeof elig)[number] | null>(
        (a, b) => (a == null || (b.avg_r ?? -9) > (a.avg_r ?? -9) ? b : a),
        null,
      )
      return [tf.timeframe, best?.ema ?? null]
    }),
  )

  return (
    <div className="rounded-xl border border-hairline bg-page/40 p-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group flex w-full cursor-pointer items-center gap-2 text-left"
      >
        <span className="h-3 w-1 rounded-full" style={{ backgroundColor: '#199e70' }} />
        <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">
          Which EMA works best — measured, by timeframe
        </span>
        <ExpandIcon open={open} className="ml-auto" />
      </button>
      {!open ? null : rankings.error ? (
        <p className="mt-3 text-xs text-ink-muted">Couldn’t load the per-EMA rankings.</p>
      ) : present.length === 0 ? (
        <p className="mt-3 text-xs text-ink-muted">
          No isolated per-EMA runs recorded yet. Run a Bounce backtest with a single EMA selected
          (e.g. just the 200 EMA) — those get ranked here so you can compare each EMA on its own
          full set of bounces.
        </p>
      ) : (
        <div className="mt-3">
          <div className="overflow-x-auto">
            {/* 440px overflowed a phone for what is usually EMA x 2-3
                timeframes; 300px still keeps the cells legible. */}
            <table className="w-full min-w-[300px] text-left tabular-nums">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-muted">
                  <th className="px-2 py-1.5 font-medium">EMA</th>
                  {tfs.map((tf) => (
                    <th key={tf.timeframe} className="px-2 py-1.5 text-right font-semibold text-ink-2">
                      {TF_NAME[tf.timeframe] ?? tf.timeframe}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {present.map((ema) => (
                  <tr key={ema} className="border-t border-hairline">
                    <td className="px-2 py-1.5 text-[13px] font-bold text-ink-2">{emaShort(ema)}</td>
                    {tfs.map((tf) => {
                      const c = cellOf(tf, ema)
                      const isBest = bestByTf.get(tf.timeframe) === ema
                      if (!c)
                        return (
                          <td key={tf.timeframe} className="px-2 py-1.5 text-right text-ink-muted">
                            —
                          </td>
                        )
                      return (
                        <td key={tf.timeframe} className="px-1.5 py-1.5 text-right">
                          <div
                            className={`inline-flex flex-col items-end rounded-md px-1.5 py-0.5 ${
                              isBest ? 'bg-up/10 ring-1 ring-inset ring-up/30' : ''
                            }`}
                          >
                            <span className={`text-[13px] font-bold ${rTone(c.avg_r)}`}>
                              {c.avg_r == null ? '—' : `${c.avg_r > 0 ? '+' : ''}${c.avg_r.toFixed(2)}R`}
                            </span>
                            <span className="text-[10px] text-ink-muted">
                              {wrPct(c.win_rate)} · {c.trades}t
                            </span>
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Hint as="p" className="mt-2 text-[11px] leading-snug text-ink-muted">
            <span className="font-semibold text-ink-2">avg R</span> per trade (expectancy) is the
            headline; <span className="font-semibold text-ink-2">win% · trades</span> below it.{' '}
            <span className="rounded bg-up/10 px-1 text-up ring-1 ring-inset ring-up/30">boxed</span>{' '}
            = best EMA that timeframe (≥ {EMA_BEST_MIN_TRADES} trades). Pooled across the three
            Bounce variants + the recommended tickers (LONG), each EMA run in isolation. The slower
            EMAs shine on Weekly/1h; the 18 EMA leads on Daily.
          </Hint>
        </div>
      )}
    </div>
  )
}

// The saved-run leaderboard often lists the SAME ticker several times — each is a
// different setup (usually a different EMA scope). These turn a row's defining
// settings into a compact tag so the duplicates read as what they are.
const emaTag = (emas: string | null) =>
  emas
    ? emas.split(',').map((e) => e.trim().replace('EMA', 'E')).join('/')
    : 'All EMAs'
function targetTag(r: SavedBacktest): string {
  if (r.target_scale_pct <= 0) return 'no target'
  if (r.target_scale_pct >= 100) return `${r.target_r}R`
  return `${r.target_r}R·${r.target_scale_pct}%`
}
/** The extra settings (beyond EMA) that distinguish otherwise-similar runs. */
function setupExtras(r: SavedBacktest): string {
  const parts = [targetTag(r)]
  if (r.bounce_filters) parts.push(r.bounce_filters.split(',').map((f) => `+${f}`).join(''))
  if (r.require_context) parts.push('ctx')
  if (r.stop_source === 'atr') parts.push(`ATR×${r.stop_atr_mult}`)
  return parts.join(' · ')
}
function setupTitle(r: SavedBacktest): string {
  const bits = [
    isBounceStrategy(r.strategy_id) ? emaTag(r.emas) : null,
    setupExtras(r),
    r.trail ? `trail ${r.trail}` : null,
    `${r.start_date} → ${r.end_date ?? 'now'}`,
    r.direction && r.direction !== 'LONG' ? r.direction : null,
  ].filter(Boolean)
  return bits.join(' · ')
}

/** Top saved backtests for this strategy, ranked by win rate. */
function Leaderboard({ saved, account }: { saved: SavedBacktest[]; account: Account }) {
  const top = [...saved]
    .sort(
      (a, b) =>
        (b.win_rate ?? -1) - (a.win_rate ?? -1) || b.trades - a.trades || b.net_pnl - a.net_pnl,
    )
    .slice(0, 10)
  // the top 10 stay chosen by win rate; a header click only re-orders them
  // (# keeps each row's win-rate rank)
  const rank = new Map(top.map((r, i) => [r.id, i + 1]))
  const sort = useSortBy(top, {
    rank: (r) => -(rank.get(r.id) ?? 99),
    ticker: (r) => displayCode(r.code),
    tf: (r) => r.timeframe,
    trades: (r) => r.trades,
    win: (r) => r.win_rate,
    pnl: (r) => r.net_pnl,
    roi: (r) => r.return_pct,
  })
  return (
    <Panel title="Backtest Leaderboard — Top by Win Rate" accent="#0ca30c">
      {top.length === 0 ? (
        <p className="text-xs text-ink-muted">
          Run backtests on the{' '}
          <a href="#/backtest" className="text-ink-2 underline decoration-edge hover:text-ink">
            Backtest page
          </a>{' '}
          and hit “Save results” — your best tickers for this strategy show up here.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-ink-muted">
              <tr>
                <SortTh label="#" k="rank" sort={sort} className="px-2 py-1.5 text-left font-medium" />
                <SortTh label="Ticker" k="ticker" sort={sort} className="px-2 py-1.5 text-left font-medium" />
                <th className="hidden px-2 py-1.5 text-left font-medium md:table-cell">Setup</th>
                <SortTh label="TF" k="tf" sort={sort} className="hidden px-2 py-1.5 text-left font-medium md:table-cell" />
                <SortTh label="Trades" k="trades" sort={sort} align="right" className="hidden px-2 py-1.5 text-right font-medium md:table-cell" />
                <SortTh label="Win Rate" k="win" sort={sort} align="right" className="px-2 py-1.5 text-right font-medium" />
                <SortTh label="Net P&L" k="pnl" sort={sort} align="right" className="px-2 py-1.5 text-right font-medium" />
                <SortTh label="ROI" k="roi" sort={sort} align="right" className="hidden px-2 py-1.5 text-right font-medium md:table-cell" />
              </tr>
            </thead>
            <tbody>
              {sort.sorted.map((r) => (
                <tr key={r.id} className="border-t border-hairline">
                  <td className="px-2 py-1.5 text-ink-muted">{rank.get(r.id)}</td>
                  <td className="px-2 py-1.5">
                    <a href={stockHref(r.code, account)} className="font-medium ticker-link">
                      {displayCode(r.code)}
                    </a>
                    {/* Eight columns don't fit a phone. Below md the four
                        supporting ones are dropped and folded in here, so the
                        ranking still reads as a table on the numbers that
                        decide it: win rate and net P&L. */}
                    <span className="mt-0.5 block text-[10px] text-ink-muted md:hidden">
                      {TF_SHORT[r.timeframe] ?? r.timeframe} · {r.trades} trades ·{' '}
                      {r.return_pct > 0 ? '+' : ''}
                      {r.return_pct.toFixed(1)}% ROI
                    </span>
                  </td>
                  <td className="hidden px-2 py-1.5 md:table-cell" title={setupTitle(r)}>
                    <div className="flex flex-wrap items-center gap-1">
                      {isBounceStrategy(r.strategy_id) && (
                        <span className="rounded bg-edge/60 px-1.5 py-0.5 text-[11px] font-semibold text-ink-2">
                          {emaTag(r.emas)}
                        </span>
                      )}
                      <span className="text-[11px] text-ink-muted">{setupExtras(r)}</span>
                    </div>
                  </td>
                  <td className="hidden px-2 py-1.5 text-xs text-ink-muted md:table-cell">{TF_SHORT[r.timeframe] ?? r.timeframe}</td>
                  <td className="hidden px-2 py-1.5 text-right text-ink-2 md:table-cell">{r.trades}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-ink">
                    {r.win_rate != null ? `${(r.win_rate * 100).toFixed(0)}%` : '—'}
                  </td>
                  <td className={`px-2 py-1.5 text-right ${r.net_pnl > 0 ? 'text-up' : r.net_pnl < 0 ? 'text-down' : 'text-ink-2'}`}>
                    {r.net_pnl > 0 ? '+' : ''}
                    {r.net_pnl.toFixed(0)}
                  </td>
                  <td className={`hidden px-2 py-1.5 text-right md:table-cell ${r.return_pct > 0 ? 'text-up' : r.return_pct < 0 ? 'text-down' : 'text-ink-2'}`}>
                    {r.return_pct > 0 ? '+' : ''}
                    {r.return_pct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

/** The expanded write-up for one strategy (unchanged content, per type). */
/** The Bounce setup spelled out for ONE direction. The backend defs write the
 *  rules long-first with inline "(mirror for shorts)" notes; here each side is
 *  its own clean list so the detail page can show a single direction at a time.
 *  Variant tweaks: bounce_basic drops the trend filter; bounce_aggressive
 *  enters at the confirmation close (stop at the reversal, no SL2). */
// The four EMA-test reversal shapes, linked to their Learn reference pages.
const BOUNCE_SHAPE_LINKS: [string, string][] = [
  ['pin', 'Pin bar'],
  ['two_candle', '2-candle'],
  ['trade_through', 'Trade-through'],
  ['reclaim', 'Reclaim'],
]

function bouncePlaybook(dir: 'LONG' | 'SHORT', id: string) {
  const long = dir === 'LONG'
  const basic = id === 'bounce_basic'
  const aggressive = id === 'bounce_aggressive'

  const formation = [
    basic
      ? 'NO trend filter — the EMA stack is NOT required; take the bounce off any key EMA (18 / 50 / 100 / 200)'
      : long
        ? 'Confirmed UPTREND: EMA 18 > 50 > 100 > 200 stacked and rising'
        : 'Confirmed DOWNTREND: EMA 18 < 50 < 100 < 200 stacked and falling',
    long
      ? `Price pulls back from ABOVE and TESTS a rising 50 / 100 / 150 / 200 EMA${basic ? ' (or the 18 EMA)' : ' (the 18 EMA only when both MACD(18,50,9) and MACD(50,100,9) are above zero and bullish)'}`
      : `Price rallies from BELOW and TESTS a falling 50 / 100 / 150 / 200 EMA${basic ? ' (or the 18 EMA)' : ' (the 18 EMA only when both MACD(18,50,9) and MACD(50,100,9) are below zero and bearish)'}`,
    long
      ? 'REVERSAL candle: body ABOVE the EMA with its LOWER shadow piercing below it — a bullish PIN bar, a 2-candle reversal (shadow also below the prior low), a trade-through (closes below, reclaimed next bar) or a one-candle reclaim (opens below, closes back above)'
      : 'REVERSAL candle: body BELOW the EMA with its UPPER shadow piercing above it — a bearish PIN bar, a 2-candle reversal (shadow also above the prior high), a trade-through (closes above, rejected next bar) or a one-candle reject (opens above, closes back below)',
    long
      ? "CONFIRMATION candle: bullish, prints a HIGHER low than the reversal low and CLOSES back above the reversal candle's BODY (closing above its full HIGH = STRONG CONFIRM)"
      : "CONFIRMATION candle: bearish, prints a LOWER high than the reversal high and CLOSES back below the reversal candle's BODY (closing below its full LOW = STRONG CONFIRM)",
    long
      ? 'The EMA must be TESTED as SUPPORT: price arrives from ABOVE, it is not crossed up through'
      : 'The EMA must be TESTED as RESISTANCE: price arrives from BELOW, it is not crossed down through',
  ]

  const filters = [
    long
      ? 'Stochastics (5,3,3) OVERSOLD — %K/%D below 30 at the reversal, or a fresh bullish cross out of oversold'
      : 'Stochastics (5,3,3) OVERBOUGHT — %K/%D above 70 at the reversal, or a fresh bearish cross out of overbought',
    long
      ? 'MACD (50,100,9) bullish, or no bearish cross in the last 5 candles'
      : 'MACD (50,100,9) bearish, or no bullish cross in the last 5 candles',
    long
      ? 'Quality extras: the EMA tested ≥ 2× before · trend wave intact (higher lows) · 1R within 1–1.5 ATR'
      : 'Quality extras: the EMA tested ≥ 2× before · trend wave intact (lower highs) · 1R within 1–1.5 ATR',
    'Context is scored, never assumed — each filter (Stochastics, MACD, strong confirmation) is opt-in in a backtest so its real value can be measured',
  ]
  if (basic)
    filters.push(
      'TREND STACKED is recorded when the EMA stack happened to line up anyway — compare those trades against the rest to see what the trend filter is worth',
    )

  const riskLine = long
    ? '1R (entry − stop) ideally more than 1 ATR and less than 1.5 ATR'
    : '1R (stop − entry) ideally more than 1 ATR and less than 1.5 ATR'
  const entryStop = aggressive
    ? [
        long
          ? 'Entry: at the confirmation candle CLOSE — no wait for a break of its high'
          : 'Entry: at the confirmation candle CLOSE — no wait for a break of its low',
        long ? 'Stop: just below the REVERSAL candle low' : 'Stop: just above the REVERSAL candle high',
        riskLine,
      ]
    : [
        long
          ? 'Entry: BUY stop-limit 3–5¢ ABOVE the confirmation candle HIGH'
          : 'Entry: SELL stop-limit 3–5¢ BELOW the confirmation candle LOW',
        long
          ? 'Stop loss 1: 3–5¢ BELOW the confirmation candle low'
          : 'Stop loss 1: 3–5¢ ABOVE the confirmation candle high',
        long
          ? 'Stop loss 2: below the REVERSAL candle low — used when SL1 gives less than 1 ATR of risk'
          : 'Stop loss 2: above the REVERSAL candle high — used when SL1 gives less than 1 ATR of risk',
        riskLine,
      ]

  const management = [
    long
      ? 'Target 2R–2.5R, or a strong RESISTANCE at least near 2R (doc default 2.5R)'
      : 'Target 2R–2.5R, or a strong SUPPORT at least near 2R (doc default 2.5R)',
    'Move the stop to breakeven once price moves +1R',
    long
      ? 'Prefer V-shaped bounces; avoid LONGS into overhead resistance or a counter trend line'
      : 'Prefer Λ-shaped rejections; avoid SHORTS into support below or a counter trend line',
    'Always exit before earnings is announced',
  ]

  const recognition = long
    ? 'In a confirmed uptrend a pullback tests a rising EMA from above: a reversal candle pierces it with its LOWER shadow, then a bullish confirmation closes back above the reversal.'
    : 'In a confirmed downtrend a rally tests a falling EMA from below: a reversal candle pierces it with its UPPER shadow, then a bearish confirmation closes back below the reversal.'

  return { recognition, formation, filters, entryStop, management }
}

function StrategyDetail({
  s,
  account,
  saved,
  measured,
  measuredTf,
  fam,
}: {
  s: StrategyDef
  account: Account
  saved: SavedBacktest[]
  measured: BacktestStatByStrategy[]
  measuredTf: string
  fam: Family
}) {
  const isFs = s.id === 'bullish_force_strike'
  const isBounce = isBounceStrategy(s.id)
  const isBfb = s.id === 'breakout_from_base'
  const isTt = s.id === 'thirty_turn'
  // Bounce is two-sided; the detail shows ONE direction at a time via this switch.
  const [bounceDir, setBounceDir] = useState<'LONG' | 'SHORT'>('LONG')
  const bouncePb = isBounce ? bouncePlaybook(bounceDir, s.id) : null
  return (
    <div className="mt-4 border-t border-hairline pt-4">
      {/* Measured (unbiased) win rate up top, then the curated saved-run stats
          and the recommendations. */}
      <div className="mb-4 space-y-3">
        <MeasuredStrip rows={measured} account={account} tf={measuredTf} />
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <StatStrip saved={saved} account={account} />
          <Recommendations fam={fam} account={account} />
        </div>
      </div>

      {isFs ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-hairline bg-page/40 p-4">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-2">
                The formation at a glance
              </p>
              <ForceStrikeDiagram />
              <p className="mt-2 text-[12px] leading-snug text-ink-muted">
                An inside <span className="text-ink-2">baby</span> bar coils inside the mother range
                (a <span className="text-ink-2">neutral</span> bar does nothing), a false break traps
                the bears below the low, then a bullish EXE bar reclaims the range — long, with the
                stop under the trap and a 2R target.
              </p>
            </div>
            <Panel title="Formation — the Sequence" accent="#3987e5">
              <NumberedSteps items={s.formation} highlight />
            </Panel>
          </div>
          <Panel title="Entry — Execution Bar" accent="#fab219">
            <EntryTriggers items={s.entry_trigger} />
          </Panel>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Valid Context (need ≥ 1)" accent="#0ca30c">
              <BulletList items={s.context} marker="bg-up/60" highlight />
            </Panel>
            <Panel title="Trade Management" accent="#d03b3b">
              <BulletList items={s.management} highlight />
            </Panel>
          </div>
          <Panel title="Timeframes & Tradability" accent="#898781">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Timeframes
                </p>
                <BulletList items={s.timeframes} />
              </div>
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Tradability pre-filter
                </p>
                <BulletList items={s.screener_criteria} />
              </div>
            </div>
          </Panel>
          <Leaderboard saved={saved} account={account} />
        </div>
      ) : isBounce && bouncePb ? (
        <div className="space-y-4">
          {/* Long and short are mirror-image setups. Rather than showing both
              mixed together, a switch selects ONE direction and every rule below
              — diagram, sequence, filters, entry/stop, management — re-renders
              for just that side. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Hint className="text-[12px]">
              Bounce is a two-sided setup — pick a direction to see just that side's rules.
            </Hint>
            <div
              role="tablist"
              aria-label="Bounce direction"
              className="inline-flex rounded-lg border border-hairline bg-page/40 p-0.5 text-[12px] font-semibold"
            >
              <button
                type="button"
                role="tab"
                aria-selected={bounceDir === 'LONG'}
                onClick={() => setBounceDir('LONG')}
                className={`rounded-md px-3 py-1 transition ${
                  bounceDir === 'LONG' ? 'bg-up/15 text-up' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                ▲ Long
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={bounceDir === 'SHORT'}
                onClick={() => setBounceDir('SHORT')}
                className={`rounded-md px-3 py-1 transition ${
                  bounceDir === 'SHORT' ? 'bg-down/15 text-down' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                ▼ Short
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div
              className={`rounded-xl border ${
                bounceDir === 'LONG' ? 'border-up/30' : 'border-down/30'
              } bg-page/40 p-4`}
            >
              <p className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider">
                {bounceDir === 'LONG' ? (
                  <span className="rounded border border-up/50 px-1.5 py-px text-[10px] text-up">▲ Long</span>
                ) : (
                  <span className="rounded border border-down/50 px-1.5 py-px text-[10px] text-down">▼ Short</span>
                )}
                <span className="text-ink-2">
                  {bounceDir === 'LONG' ? 'Bounce off support' : 'Rejection at resistance'}
                </span>
              </p>
              <BounceDiagram dir={bounceDir} />
              <p className="mt-2 text-[12px] leading-snug text-ink-muted">
                {bouncePb.recognition}{' '}
                {s.id === 'bounce_aggressive'
                  ? bounceDir === 'LONG'
                    ? 'Aggressive: enter at the confirmation CLOSE, stop below the reversal low.'
                    : 'Aggressive: enter at the confirmation CLOSE, stop above the reversal high.'
                  : bounceDir === 'LONG'
                    ? 'Enter on a stop above the confirmation; stop below it (SL1) or the reversal (SL2); target 2.5R.'
                    : 'Enter on a stop below the confirmation; stop above it (SL1) or the reversal (SL2); target 2.5R.'}
              </p>
            </div>
            <Panel
              title={`Setup — the Sequence (${bounceDir === 'LONG' ? 'long' : 'short'})`}
              accent="#3987e5"
            >
              <NumberedSteps items={bouncePb.formation} highlight />
              {/* The reversal candle (step 3) is one of four EMA-test shapes —
                  link each to its Learn reference. */}
              <div className="mt-3 border-t border-hairline pt-2.5">
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Reversal Shapes — Learn
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {BOUNCE_SHAPE_LINKS.map(([key, label]) => (
                    <a
                      key={key}
                      href={`#/learn/patterns/bounce/${key}`}
                      title={`Learn the ${label} shape`}
                      className="rounded-full border px-2 py-0.5 text-[11px] font-semibold transition hover:brightness-125"
                      style={{ borderColor: '#46b3a355', color: '#46b3a3' }}
                    >
                      {label}
                    </a>
                  ))}
                </div>
              </div>
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Setup Filters (make it valid)" accent="#0ca30c">
              <BulletList items={bouncePb.filters} marker={bounceDir === 'LONG' ? 'bg-up/60' : 'bg-down/60'} highlight />
            </Panel>
            <Panel title="Entry & Stop Rules" accent="#fab219">
              <BulletList items={bouncePb.entryStop} highlight />
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Trade Management" accent="#d03b3b">
              <BulletList items={bouncePb.management} highlight />
            </Panel>
            <Panel title="Timeframes & Tradability" accent="#898781">
              <div className="grid grid-cols-1 gap-x-8 gap-y-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Timeframes
                  </p>
                  <BulletList items={s.timeframes} />
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tradability pre-filter
                  </p>
                  <BulletList items={s.screener_criteria} />
                </div>
              </div>
            </Panel>
          </div>
          <Leaderboard saved={saved} account={account} />
        </div>
      ) : isTt ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-hairline bg-page/40 p-4">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-2">The setup at a glance</p>
              <ThirtyTurnDiagram />
              
            </div>
            <Panel title="Setup — the Sequence" accent="#3987e5">
              <NumberedSteps items={s.formation} highlight />
            </Panel>
          </div>
          <ThirtyTurnEvidence />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Context (valid = a volatile name)" accent="#0ca30c">
              <BulletList items={s.context} marker="bg-up/60" highlight />
            </Panel>
            <Panel title="Entry & Stop" accent="#fab219">
              <BulletList items={s.entry_trigger} highlight />
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Trade Management" accent="#d03b3b">
              <BulletList items={s.management} highlight />
            </Panel>
            <Panel title="Timeframes & Tradability" accent="#898781">
              <div className="grid grid-cols-1 gap-x-8 gap-y-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Timeframes</p>
                  <BulletList items={s.timeframes} />
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Tradability pre-filter</p>
                  <BulletList items={s.screener_criteria} />
                </div>
              </div>
            </Panel>
          </div>
          <Leaderboard saved={saved} account={account} />
        </div>
      ) : isBfb ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-hairline bg-page/40 p-4">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-2">
                The formation at a glance
              </p>
              <BreakoutDiagram />
              <p className="mt-2 text-[12px] leading-snug text-ink-muted">
                Price ranges under a <span className="text-ink-2">flat-top resistance</span> tested
                at least three times on same / higher lows. When a{' '}
                <span className="text-ink-2">breakout candle</span> closes its whole body above that
                level — still near the rising 20 EMA, in a confirmed uptrend with ≥ 1 momentum
                indicator bullish — a buy-stop above its high enters the new trend. Stop 1.5 ATR
                under the resistance, target 2R. The longer it ranges, the harder it breaks.
              </p>
            </div>
            <Panel title="Formation — the Sequence" accent="#3987e5">
              <NumberedSteps items={s.formation} highlight />
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Confirmed Trend + Momentum" accent="#0ca30c">
              <BulletList items={s.context} marker="bg-up/60" highlight />
            </Panel>
            <Panel title="Entry Trigger" accent="#fab219">
              <BulletList items={s.entry_trigger} highlight />
            </Panel>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Panel title="Trade Management" accent="#d03b3b">
              <BulletList items={s.management} highlight />
            </Panel>
            <Panel title="Timeframes & Tradability" accent="#898781">
              <div className="grid grid-cols-1 gap-x-8 gap-y-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Timeframes
                  </p>
                  <BulletList items={s.timeframes} />
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tradability pre-filter
                  </p>
                  <BulletList items={s.screener_criteria} />
                </div>
              </div>
            </Panel>
          </div>
          <Leaderboard saved={saved} account={account} />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
          <Panel title="Formation" accent="#3987e5">
            <BulletList items={s.formation} />
          </Panel>
          <Panel title="Valid Context" accent="#0ca30c">
            <BulletList items={s.context} highlight />
          </Panel>
          <Panel title="Entry Trigger" accent="#fab219">
            <BulletList items={s.entry_trigger} highlight />
          </Panel>
          <Panel title="Trade Management" accent="#d03b3b">
            <BulletList items={s.management} highlight />
          </Panel>
        </div>
      )}

      <div className="mt-4">
        <RiskSizingPanel />
      </div>

      {(isFs || isBounce || isBfb || isTt) && s.status.screener && (
        <div className="mt-5 border-t border-hairline pt-5">
          {isFs ? (
            <ForceStrikeFunnel account={account} />
          ) : isBounce ? (
            <div className="space-y-5">
              <BounceFunnel account={account} strategyId={s.id} />
              <BounceScanner account={account} strategyId={s.id} />
            </div>
          ) : isTt ? (
            <ThirtyTurnFunnel account={account} spec={s.screener_spec ?? null} />
          ) : (
            <p className="mb-1 text-sm text-ink-muted">
              Live scanning for BFB isn't wired yet — screen for liquid candidates, then backtest
              the breakout over the cached history.
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {s.screener_spec && (
              <GoLink href={`#/screener/${s.id}`} size="md" title="Build a custom screen from this strategy">
                Open in Screener
              </GoLink>
            )}
            {s.status.backtest && (
              <GoLink href="#/backtest" size="md">
                Backtest This Strategy
              </GoLink>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** One gallery tile: the attractive collapsed summary (badges, blurb, backtest
 *  stats, recommended tickers) that expands in place to the full write-up. */
function StrategyTile({
  s,
  fam,
  account,
  saved,
  measured,
  measuredTf,
  open,
  onToggle,
}: {
  s: StrategyDef
  fam: Family
  account: Account
  saved: SavedBacktest[]
  measured: BacktestStatByStrategy[]
  measuredTf: string
  open: boolean
  onToggle: () => void
}) {
  // On expand, bring the panel up into view so its content isn't left below the
  // fold. Skip the first render (a persisted-open tile shouldn't yank the page
  // on load) — only scroll when the user actually toggles it open.
  const ref = useRef<HTMLElement>(null)
  const mounted = useRef(false)
  useEffect(() => {
    if (open && mounted.current) {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    mounted.current = true
  }, [open])

  return (
    <section
      ref={ref}
      style={{ scrollMarginTop: 16 }}
      className={`flex flex-col rounded-xl border border-hairline bg-surface transition-colors ${
        open ? 'p-5 md:col-span-2 xl:col-span-3' : 'ui-lift p-4 hover:border-edge'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 h-9 w-1 shrink-0 rounded-full" style={{ backgroundColor: fam.accent }} />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex items-center gap-2 text-left text-[15px] font-semibold hover:text-ink"
          >
            {s.name}
          </button>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Chip label={s.direction === 'BOTH' ? 'Long & Short' : s.direction} tone={s.direction === 'SHORT' ? 'muted' : 'up'} />
            {ROADMAP.map(([key, label]) => (
              <Chip key={key} label={s.status[key] ? label : `${label} — soon`} tone={s.status[key] ? 'up' : 'muted'} />
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? 'Close details' : 'Show details'}
          className="group shrink-0 cursor-pointer"
        >
          <ExpandIcon open={open} />
        </button>
      </div>

      <p className={`mt-2 text-sm text-ink-muted ${open ? '' : 'line-clamp-2'}`}>{s.summary}</p>

      {!open && (
        <div className="mt-3 space-y-3">
          <MeasuredStrip rows={measured} account={account} tf={measuredTf} />
          <StatStrip saved={saved} account={account} />
          {/* Collapsed: show curated chips only — the live scan fires when opened. */}
          <Recommendations fam={fam} account={account} live={false} />
        </div>
      )}

      <Collapse open={open}>
        <StrategyDetail s={s} account={account} saved={saved} measured={measured} measuredTf={measuredTf} fam={fam} />
</Collapse>
    </section>
  )
}

/** The rendered strategy write-up (docs/STRATEGIES.md, published as a page). It is
 *  private to the owner's claude.ai account — the link just saves finding it. */
const STRATEGY_REFERENCE_URL =
  'https://claude.ai/code/artifact/b94a9d8c-7d5c-4ba5-a005-1a37cf7267a6'

type DirFilter = 'all' | 'LONG' | 'SHORT'

export function StrategiesPage({ account }: { account: Account }) {
  // Restore the funnel/list scroll position when returning from a stock page,
  // so drilling into a result and coming back doesn't dump you at the top.
  useScrollMemory('strategies')
  const confirm = useConfirm()
  const [statsVersion, setStatsVersion] = useState(0)
  // Which timeframe the Measured Win Rate strips show — default Daily.
  const [statsTf, setStatsTf] = useState('DAY')
  const strategies = usePolling(getStrategies, 600_000)
  const { active: bounceOn } = useStrategyToggles() // re-render (and re-group) on a switch flip
  const savedBt = usePolling(getSavedBacktests, 120_000)
  const measuredBt = usePolling(() => getBacktestStatsByStrategy(statsTf), 120_000, [statsVersion, statsTf])
  const statsTfs = usePolling(getBacktestStatTimeframes, 300_000, [statsVersion])
  const loading = strategies.data === null && !strategies.error
  const hasMeasured = (measuredBt.data ?? []).length > 0 || (statsTfs.data ?? []).length > 0
  // Keep the default on Daily, but if there are no Daily runs at all, fall back to
  // the first timeframe that does have data so the strips aren't blank.
  useEffect(() => {
    const list = statsTfs.data
    if (list && list.length && !list.includes(statsTf)) {
      setStatsTf(list.includes('DAY') ? 'DAY' : list[0])
    }
  }, [statsTfs.data, statsTf])
  const resetStats = async () => {
    if (
      !(await confirm({
        title: 'Reset measured win-rate stats?',
        message:
          'Clears the win rate recorded from every backtest run (Strategies + each stock page). Your SAVED backtests are not affected. Stats rebuild as you run new backtests.',
        confirmLabel: 'Reset stats',
        cancelLabel: 'Cancel',
        tone: 'danger',
      }))
    )
      return
    await resetBacktestStats().catch(() => {})
    setStatsVersion((v) => v + 1)
  }

  // Accordion: at most one strategy expanded at a time, persisted across nav.
  const [openId, setOpenId] = useState<string | null>(
    () => sessionStorage.getItem('strategies.openId') || null,
  )
  useEffect(() => {
    if (openId) sessionStorage.setItem('strategies.openId', openId)
    else sessionStorage.removeItem('strategies.openId')
  }, [openId])

  // Search + filters.
  const [query, setQuery] = useState('')
  const [dir, setDir] = useState<DirFilter>('all')
  const [withData, setWithData] = useState(false)

  const savedFor = (id: string) => (savedBt.data ?? []).filter((r) => r.strategy_id === id)
  const measuredFor = (id: string) =>
    (measuredBt.data ?? []).filter((r) => r.strategy_id === id)

  const matches = (s: StrategyDef) => {
    const q = query.trim().toLowerCase()
    if (q) {
      const hay = `${s.name} ${s.summary} ${s.id} ${familyOf(s.id)?.name ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    if (dir === 'LONG' && !(s.direction === 'LONG' || s.direction === 'BOTH')) return false
    if (dir === 'SHORT' && !(s.direction === 'SHORT' || s.direction === 'BOTH')) return false
    if (withData && savedFor(s.id).length === 0) return false
    return true
  }

  // Group the filtered strategies by family, preserving family + registry order.
  const grouped = useMemo(() => {
    const all = strategies.data ?? []
    return FAMILIES.map((fam) => ({
      fam,
      items: fam.ids
        .map((id) => all.find((s) => s.id === id))
        .filter((s): s is StrategyDef => !!s && matches(s)),
      // the Bounce family stays (with its switch) even with every variant off
    })).filter((g) => g.items.length > 0 || (g.fam.key === 'bounce' && !query && dir === 'all' && !withData))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strategies.data, query, dir, withData, savedBt.data, bounceOn])

  const total = (strategies.data ?? []).length
  const shown = grouped.reduce((n, g) => n + g.items.length, 0)

  const dirChip = (key: DirFilter, label: string) => (
    <button
      key={key}
      type="button"
      onClick={() => setDir(key)}
      aria-pressed={dir === key}
      className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${
        dir === key ? 'border-brand/60 bg-brand/10 text-brand' : 'border-hairline text-ink-muted hover:text-ink-2'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><PageIcon name="strategies" size="sm" />Strategies</h2>
        <Hint as="span">Transcribed from Trading Strategies.docx — verify the rules match your document</Hint>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {hasMeasured && (
            <button
              type="button"
              onClick={resetStats}
              title="Clear the win rate recorded from every backtest run (saved backtests are untouched)"
              className="cursor-pointer rounded-lg border border-edge px-2.5 py-1 text-xs font-semibold text-ink-muted hover:border-down/50 hover:text-down"
            >
              Reset stats
            </button>
          )}
          <GoLink
            href={STRATEGY_REFERENCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Full plain-English rules for every strategy and exit — opens on claude.ai (private to you)"
            external
            size="md"
          >
            Strategy Reference
          </GoLink>
        </div>
      </div>

      {/* Timeframe selector for the Measured Win Rate strips (default Daily). */}
      {(statsTfs.data ?? []).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-ink-muted">Measured win rate timeframe</span>
          <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5">
            {(statsTfs.data ?? []).map((tf) => (
              <button
                key={tf}
                type="button"
                aria-pressed={statsTf === tf}
                onClick={() => setStatsTf(tf)}
                className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold transition ${
                  statsTf === tf ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {TF_NAME[tf] ?? tf}
              </button>
            ))}
          </div>
          <Hint as="span">— each strategy’s win rate is for this timeframe only, not blended.</Hint>
        </div>
      )}

      {/* Search + filter bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface p-3">
        <div className="relative min-w-56 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted">🔍</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search strategies — name, rule, family…"
            className="w-full rounded-lg border border-hairline bg-page py-2 pl-9 pr-3 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {dirChip('all', 'All')}
          {dirChip('LONG', 'Long')}
          {dirChip('SHORT', 'Short')}
        </div>
        <button
          type="button"
          onClick={() => setWithData((v) => !v)}
          aria-pressed={withData}
          title="Only strategies you've saved a backtest for"
          className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${
            withData ? 'border-up/60 bg-up/10 text-up' : 'border-hairline text-ink-muted hover:text-ink-2'
          }`}
        >
          ✓ With backtest data
        </button>
        <span className="ml-auto text-[11px] tabular-nums text-ink-muted">
          {shown}/{total} shown
        </span>
      </div>

      {strategies.error && <ErrorNote onRetry={strategies.refresh}>{strategies.error}</ErrorNote>}
      {loading && <SkeletonBar className="h-72 w-full" />}

      {!loading && grouped.length === 0 && (
        <p className="rounded-xl border border-dashed border-hairline bg-page/40 px-4 py-10 text-center text-sm text-ink-muted">
          No strategies match your search / filters.
        </p>
      )}

      {grouped.map(({ fam, items }) => (
        <section key={fam.key} className="space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="h-4 w-1.5 rounded-full" style={{ backgroundColor: fam.accent }} />
            <h3 className="text-sm font-bold uppercase tracking-wider text-ink-2">{fam.name}</h3>
            <span className="rounded-full border border-hairline px-1.5 py-px text-[10px] font-semibold tabular-nums text-ink-muted">
              {items.length}
            </span>
            <p className="hidden truncate text-xs text-ink-muted sm:block">{fam.blurb}</p>
          </div>
          {/* One Bounce variant on at a time: the switch lives on the family. */}
          {fam.key === 'bounce' && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-ink-muted">
                Only the strategy you switch on is scanned, tracked and shown across the app. Turning one on turns the others off.
              </p>
              <BounceSwitch compact />
            </div>
          )}
          {/* What actually differs across the three Bounce variants. */}
          {fam.key === 'bounce' && items.length > 1 && <BounceCompare />}
          {/* Pinned: which EMA has the best measured expectancy, per timeframe. */}
          {fam.key === 'bounce' && fam.statIds.length > 0 && <EmaRankingPanel key={fam.statIds.join()} statIds={fam.statIds} />}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((s) => (
              <StrategyTile
                key={s.id}
                s={s}
                fam={fam}
                account={account}
                saved={savedFor(s.id)}
                measured={measuredFor(s.id)}
                measuredTf={statsTf}
                open={openId === s.id}
                onToggle={() => setOpenId((cur) => (cur === s.id ? null : s.id))}
              />
            ))}
          </div>
        </section>
      ))}

      <Hint>
        <span className="font-semibold text-ink-2">Measured Win Rate</span> is scored from EVERY
        backtest you run (unbiased), split long / short. The saved-run stats (best stock, Top-ROI)
        come only from runs you chose to <em>Save</em>. The ★ recommended tickers fit each
        strategy's profile (2026 swing / momentum / breakout research) — always confirm with a
        backtest before trading. All orders stay hardlocked to the paper account.
      </Hint>
    </div>
  )
}
