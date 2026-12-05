import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fresh, getCandles, getTradeAutopsy, getTradeCharts, putTradeNote, startTradeCharts, tradeExportUrl } from '../../api/client'
import { displayCode, money } from '../../lib/format'
import { focusAnchor } from '../../lib/focusAnchor'
import { useAccount } from '../../lib/account'
import { pushToast } from '../../lib/toast'
import type {
  Account,
  AutopsyEvidence,
  AutopsyStats,
  AutopsyTrade,
  CandlePoint,
  TradeAutopsy,
  TradeChartsJob,
} from '../../types'
import { StockPriceChart, type FillMarker } from '../charts/Charts'
import { FilterPills } from '../ui/FilterPills'
import { Pager, usePager } from '../ui/Pager'
import { SkeletonBar } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { StopStudy } from './StopStudy'
import { RulesPanel } from './RulesPanel'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { InfoTip } from '../ui/Tooltip'
import { useConfirm } from '../ui/ConfirmDialog'

/* Trade Lessons: every closed position graded from its own chart
 * (backend services/trade_autopsy.py) - the entry (setup or chase?), the exit
 * (too early, gave back, held too long, shaken out?), the rules kept, what
 * other exits would have made, and what it all adds up to: the leaks to fix,
 * the habits to keep and the stocks you trade best. */

const pct = (v: number | null | undefined, d = 1) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`
const rate = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const tone = (v: number | null | undefined) =>
  v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2'
const day = (s: string | null) => (s ? s.slice(0, 10) : '—')

/** What to do about each tag, in one line - the lesson cards' advice. */
const ADVICE: Record<string, string> = {
  Chase: 'Wait for a pullback to the 20-day line instead of buying a vertical run.',
  'Stretched Entry':
    'One warning sign at the buy (stretched, hot RSI or a big green day) - size down or wait a day.',
  'Falling Knife':
    'Let the drop stop first: wait for a higher low or a reclaim of the 20-day line.',
  'Against the Trend': 'Below a falling 200-day line, only take a strategy signal, never a hunch.',
  'No Clear Setup': 'Name the setup before you buy. No setup, no trade.',
  'Sold Too Early': 'Let winners run: trail the stop instead of selling the first pop.',
  'Gave Back Gains': 'Once up 3 ATR, trail the stop so most of the run is kept.',
  'Winner Turned Loser': 'Up 2 ATR? Move the stop to breakeven.',
  'Held Loser Too Long': 'Cut at 2 ATR / 8% - the big losses are the ones that sink the account.',
  'Late Cut': 'Decide the stop before the buy and let the order do it.',
  'Shaken Out':
    'Stops a hair under the entry get hit by noise - put them past 1.5-2 ATR or below the swing low.',
  'No Stop Order': 'Place the stop order with the buy.',
  'Averaged Down': "Don't add to a loser - add to winners only.",
  Pullback: 'Buying the dip in an uptrend works for you - keep looking for it.',
  Breakout: 'Breakouts on volume work for you.',
  'Strategy Signal': "The app's strategy signals are your better entries.",
  'Good Exit': 'These exits kept most of the move - repeat what you did here.',
  'Cut Quickly': 'Small, fast losses: the rule working.',
  'Source Call': 'Trades a video source called first.',
}

/** A tag's advice; every card gets a line, so cards side by side line up
 *  ("Strategy: Force Strike" had none, so its card sat a line shorter). */
const adviceFor = (key: string) =>
  ADVICE[key] ??
  (key.startsWith('Strategy: ') ? `${key.slice(10)} setups work for you - take them when they fire.` : '')

const GRADE: Record<string, { cls: string; label: string }> = {
  good: { cls: 'border-up/50 bg-up/10 text-up', label: 'Good Entry' },
  fair: { cls: 'border-edge bg-page text-ink-2', label: 'Fair Entry' },
  poor: { cls: 'border-down/50 bg-down/10 text-down', label: 'Poor Entry' },
}
const GOOD_EXITS = new Set(['Good Exit', 'Cut Quickly'])
const exitCls = (v: string) =>
  GOOD_EXITS.has(v)
    ? 'border-up/50 bg-up/10 text-up'
    : v === 'Sold Too Early' || v === 'Shaken Out'
      ? 'border-warn/50 bg-warn/10 text-warn'
      : 'border-down/50 bg-down/10 text-down'

const ALT_LABEL: Record<string, string> = {
  actual: 'What You Did',
  trail3: '3x ATR Trailing Stop',
  ema20: 'Close Below EMA20',
  fixed2r: 'Fixed 2R Target',
  hold20: 'Hold 20 Days',
}

function Chip({
  cls,
  children,
  title,
}: {
  cls: string
  children: React.ReactNode
  title?: string
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      {children}
    </span>
  )
}

function Section({
  title,
  info,
  children,
  className = '',
}: {
  title: string
  info?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={`ui-rise rounded-2xl border border-hairline bg-surface p-4 sm:p-5 ${className}`}
    >
      <h3 className="mb-3 flex items-center gap-1.5 text-[15px] font-bold text-ink">
        {title}
        {info && <InfoTip content={info} />}
      </h3>
      {children}
    </section>
  )
}

/** A centred bar: right of the middle for a gain, left for a loss. */
function RetBar({ v, max }: { v: number | null; max: number }) {
  const w = v == null || !max ? 0 : Math.min(50, (Math.abs(v) / max) * 50)
  return (
    <span className="relative block h-2 w-full rounded-full bg-page">
      <span className="absolute inset-y-0 left-1/2 w-px bg-edge" />
      <span
        className={`absolute inset-y-0 rounded-full ${v != null && v < 0 ? 'bg-down/80' : 'bg-up/80'}`}
        style={
          v != null && v < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }
        }
      />
    </span>
  )
}

/** The fix-these / keep-doing card for one tag, with its evidence. */
function LessonCard({
  e,
  bad,
  onPick,
}: {
  e: AutopsyEvidence
  bad: boolean
  onPick: (tag: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(e.key)}
      className={`ui-lift w-full rounded-xl border p-3 text-left transition-colors ${bad ? 'border-down/30 hover:border-down/60' : 'border-up/30 hover:border-up/60'}`}
      title={`Show the ${e.key} trades`}
    >
      <div className="flex items-center gap-2">
        <span className={`text-[14px] font-bold ${bad ? 'text-down' : 'text-up'}`}>{e.key}</span>
        <span className="text-[11.5px] text-ink-muted">
          {e.trades} trade{e.trades === 1 ? '' : 's'}
        </span>
        {!e.enough && (
          <Chip
            cls="ml-auto border-edge text-ink-muted"
            title="Under 5 trades on one side - a hint, not proof yet"
          >
            Small Sample
          </Chip>
        )}
      </div>
      <p className="mt-1 min-h-[1lh] text-[12.5px] text-ink-2">{adviceFor(e.key)}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px]">
        <div>
          <p className="text-ink-muted">Win Rate</p>
          <p className="font-semibold text-ink">
            {rate(e.win_rate)}{' '}
            <span className="font-normal text-ink-muted">
              vs {rate(e.rest_win_rate)} other trades
            </span>
          </p>
        </div>
        <div>
          <p className="text-ink-muted">Average Return</p>
          <p className={`font-semibold ${tone(e.avg_ret)}`}>
            {pct(e.avg_ret)}{' '}
            <span
              className="font-normal text-ink-muted"
              title={`Your other closed trades - the ones without ${e.key} - averaged ${pct(e.rest_avg_ret)}`}
            >
              vs {pct(e.rest_avg_ret)} other trades
            </span>
          </p>
        </div>
      </div>
    </button>
  )
}

function StatsTable({
  rows,
  label,
  chip,
}: {
  rows: AutopsyStats[]
  label: string
  chip?: (k: string) => string
}) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.avg_ret ?? 0)))
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-ink-muted">
            <th className="pb-1.5 font-medium">{label}</th>
            <th className="pb-1.5 text-right font-medium">Trades</th>
            <th className="pb-1.5 text-right font-medium">Win</th>
            <th className="w-[30%] pb-1.5 pl-3 font-medium">Avg Return</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-hairline/70">
              <td className="py-1.5 pr-2">
                {chip ? (
                  <Chip cls={chip(r.key)}>{r.key}</Chip>
                ) : (
                  <span className="font-semibold text-ink">{r.key}</span>
                )}
              </td>
              <td className="py-1.5 text-right tabular-nums text-ink-2">{r.trades}</td>
              <td className="py-1.5 text-right tabular-nums text-ink-2">{rate(r.win_rate)}</td>
              <td className="py-1.5 pl-3">
                <div className="flex items-center gap-2">
                  <RetBar v={r.avg_ret} max={max} />
                  <span
                    className={`w-14 shrink-0 text-right tabular-nums font-semibold ${tone(r.avg_ret)}`}
                  >
                    {pct(r.avg_ret)}
                  </span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Metric({
  label,
  value,
  cls = 'text-ink',
  hint,
}: {
  label: string
  value: string
  cls?: string
  hint?: string
}) {
  return (
    <div className="rounded-lg bg-page px-2.5 py-1.5" title={hint}>
      <p className="text-[10.5px] uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`text-[13px] font-semibold tabular-nums ${cls}`}>{value}</p>
    </div>
  )
}

/** One trade opened up: its chart, the entry and exit reads, the other exits,
 *  the rules and your own word on it. */
function TradeDetail({
  t,
  account,
  reasons,
  setups,
  onSaved,
  review,
}: {
  t: AutopsyTrade
  account: Account
  reasons: Record<string, string>
  /** setups you've written before, offered as you type */
  setups: string[]
  onSaved: (id: string, n: AutopsyTrade['my']) => void
  /** opened as part of a review run: the note box leads, Save moves on */
  review?: { at: number; total: number; next: () => void }
}) {
  const noteBox = useRef<HTMLDivElement>(null)
  const firstField = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (review) firstField.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id])
  const [candles, setCandles] = useState<CandlePoint[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [reason, setReason] = useState(t.my?.reason ?? '')
  const [note, setNote] = useState(t.my?.note ?? '')
  const [setup, setSetup] = useState(t.my?.setup ?? '')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let live = true
    const from = new Date(day(t.entry_time)).getTime()
    const days = Math.ceil((Date.now() - from) / 86_400_000) + 160
    getCandles(t.code, days, 'DAY', false, true)
      .then((c) => live && setCandles(c))
      .catch((e) => live && setErr(String(e?.message ?? e)))
    return () => {
      live = false
    }
  }, [t.code, t.entry_time])
  const fills: FillMarker[] = t.fills.map((f) => ({
    date: f.time.slice(0, 10),
    price: f.price,
    side: (f.side === 'open') === (t.direction === 'LONG') ? 'BUY' : 'SELL',
    // share counts stay off a Real chart: shares x price is the position size
    qty: account === 'real' ? undefined : f.qty,
    pairQty: f.qty, // links each buy to the sell that closed it (never shown)
    label: `${f.side === 'open' ? 'Buy' : 'Sell'}${account === 'real' ? '' : ` ${f.qty}`} @ ${f.price.toFixed(2)}${f.type && f.type !== 'NORMAL' ? ` (${f.type.replace(/_/g, ' ').toLowerCase()})` : ''}`,
  }))
  const visibleFrom = (() => {
    const d = new Date(day(t.entry_time))
    d.setDate(d.getDate() - 90)
    return d.toISOString().slice(0, 10)
  })()
  const e = t.entry
  const x = t.exit
  const alts = t.alt
    ? (Object.keys(ALT_LABEL) as (keyof typeof ALT_LABEL)[]).map((k) => ({
        k,
        ...t.alt![k as keyof NonNullable<AutopsyTrade['alt']>],
      }))
    : []
  const altMax = Math.max(1, ...alts.map((a) => Math.abs(a.ret_pct ?? 0)))
  const save = async () => {
    setSaving(true)
    try {
      const n = await putTradeNote(account, t.id, reason || null, note || null, setup || null)
      onSaved(t.id, n.reason || n.note || n.setup ? n : null)
      pushToast('Saved your note on this trade', { tone: 'success' })
      review?.next()
    } catch (ex) {
      pushToast(`Could not save: ${String((ex as Error)?.message ?? ex)}`, { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      data-expanded
      className="ui-rise mt-2 space-y-3 rounded-xl border border-hairline bg-page/40 p-3"
    >
      <StockPriceChart
        candles={candles}
        fills={fills}
        loading={candles === null && !err}
        title={displayCode(t.code)}
        timeframe="DAY"
        visibleFrom={visibleFrom}
        focusRange={{ x1: day(t.entry_time), x2: day(t.exit_time) }}
        buyLabel="Buy"
        sellLabel="Sell"
        zoomable
        heightClass="h-[22rem]"
        emptyText={err ? `Chart unavailable: ${err}` : 'No saved chart for this stock yet'}
      />
      <div className="grid gap-3 @3xl:grid-cols-2">
        <div className="rounded-xl border border-hairline bg-surface p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-bold text-ink">The Entry</p>
            {e && <Chip cls={GRADE[e.grade].cls}>{e.type}</Chip>}
            {e && <span className="text-[11.5px] text-ink-muted">{GRADE[e.grade].label}</span>}
          </div>
          {e ? (
            <>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                <Metric
                  label="Trend"
                  value={e.trend === 'up' ? 'Uptrend' : e.trend === 'down' ? 'Downtrend' : 'Mixed'}
                  cls={
                    e.trend === 'up' ? 'text-up' : e.trend === 'down' ? 'text-down' : 'text-ink-2'
                  }
                  hint="Uptrend: above a rising 50-day line, itself above the 200-day. Downtrend: below a falling 200-day."
                />
                <Metric
                  label="Above EMA20"
                  value={e.ext_atr == null ? '—' : `${e.ext_atr.toFixed(1)} ATR`}
                  cls={(e.ext_atr ?? 0) >= 3 ? 'text-down' : 'text-ink'}
                  hint="How stretched the buy was: distance above the 20-day line in average daily ranges. 3+ is stretched."
                />
                <Metric
                  label="5-Day Run"
                  value={pct(e.run5_pct, 0)}
                  cls={(e.run5_pct ?? 0) >= 15 ? 'text-down' : 'text-ink'}
                  hint="The move in the 5 days before the buy."
                />
                <Metric
                  label="RSI"
                  value={e.rsi == null ? '—' : e.rsi.toFixed(0)}
                  cls={(e.rsi ?? 0) >= 75 ? 'text-down' : 'text-ink'}
                  hint="RSI(14) the day before. 75+ is hot."
                />
                <Metric
                  label="Day Move"
                  value={pct(e.day_pct, 1)}
                  hint="The buy price against the day before's close."
                />
                <Metric
                  label="In Day Range"
                  value={e.day_pos == null ? '—' : `${Math.round(e.day_pos * 100)}%`}
                  hint="Where the fill sat in that day's low-high range: 100% = bought the high."
                />
              </div>
              {(e.strategies.length > 0 || t.sources.length > 0 || e.fomo_flags.length > 0) && (
                <ul className="mt-2 space-y-1 text-[12px]">
                  {e.strategies.length > 0 && (
                    <li className="text-up">
                      ✓ Strategy signal at the buy: {e.strategies.join(', ')}
                    </li>
                  )}
                  {t.sources.map((s) => (
                    <li key={s.source} className="text-ink-2">
                      ◆ {s.source} called it bullish on {s.date}
                    </li>
                  ))}
                  {e.fomo_flags.map((f) => (
                    <li key={f} className="text-down">
                      ⚠ {f}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="text-[12.5px] text-ink-muted">
              No saved chart for this stock - the entry can't be graded yet.
            </p>
          )}
        </div>
        <div className="rounded-xl border border-hairline bg-surface p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-bold text-ink">The Exit</p>
            {x && <Chip cls={exitCls(x.verdict)}>{x.verdict}</Chip>}
            {t.exit_kind && <span className="text-[11.5px] text-ink-muted">{t.exit_kind}</span>}
          </div>
          {x ? (
            <>
              <p className="mb-2 text-[12.5px] text-ink-2">
                {x.why ? x.why.charAt(0).toUpperCase() + x.why.slice(1) + '.' : ''}
              </p>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                <Metric
                  label="Best Open Gain"
                  value={pct(x.mfe_pct)}
                  cls="text-up"
                  hint="The highest the trade got while you held it (MFE)."
                />
                <Metric
                  label="Worst Open Loss"
                  value={pct(x.mae_pct)}
                  cls="text-down"
                  hint="The lowest it got while you held it (MAE)."
                />
                <Metric
                  label="Kept of Best"
                  value={x.captured == null ? '—' : `${Math.round(x.captured * 100)}%`}
                  hint="How much of the best open gain the sale kept."
                />
                <Metric
                  label="10 Days Later"
                  value={pct(x.after10_pct)}
                  cls={tone(x.after10_pct == null ? null : -x.after10_pct)}
                  hint="The price 10 days after the sale against the sale price. Green = it fell after you sold (a good sale); red = it kept going without you."
                />
                <Metric
                  label="20 Days Later"
                  value={pct(x.after20_pct)}
                  cls={tone(x.after20_pct == null ? null : -x.after20_pct)}
                />
                <Metric
                  label="Stop Placed"
                  value={
                    t.stop?.dist_pct != null
                      ? `${t.stop.dist_pct.toFixed(1)}% · ${t.stop.dist_atr?.toFixed(1)} ATR`
                      : t.stop?.kind === 'lock_only'
                        ? 'Profit lock only'
                        : t.had_stop
                          ? 'Yes'
                          : 'None'
                  }
                  cls={
                    t.stop?.dist_atr != null
                      ? t.stop.dist_atr < 1
                        ? 'text-down'
                        : t.stop.dist_atr >= 2
                          ? 'text-up'
                          : 'text-ink'
                      : t.had_stop
                        ? 'text-ink'
                        : 'text-down'
                  }
                  hint={
                    t.stop?.dist_pct != null
                      ? `The first stop under the buy${t.stop.trail ? ` (trailing ${t.stop.trail})` : ''}: ${t.stop.price} - ${t.stop.below_swing ? 'under' : 'above'} the 10-day swing low ${t.stop.swing_low}${(t.stop.after_days ?? 0) > 0 ? `, placed ${t.stop.after_days} days after the buy` : ''}. Under 1 ATR gets hit by noise.`
                      : 'A stop or trailing-stop sell order between the buy and the sale.'
                  }
                />
              </div>
            </>
          ) : (
            <p className="text-[12.5px] text-ink-muted">
              No saved chart - the exit can't be graded yet.
            </p>
          )}
        </div>
      </div>
      <div className="grid gap-3 @3xl:grid-cols-2">
        {alts.length > 0 && (
          <div className="rounded-xl border border-hairline bg-surface p-3">
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink">
              Other Exits on the Same Buy
              <InfoTip
                content={
                  'Each one starts from your first buy price and day.\n**Trailing stop**: 2 ATR stop, then 3 ATR under the highest high.\n**EMA20**: sell the open after a close below it.\n**2R**: 1.5 ATR stop, 3 ATR target.\n**Hold 20**: sell 20 days later.'
                }
              />
            </p>
            <div className="space-y-1.5">
              {alts.map((a) => (
                <div
                  key={a.k}
                  className="grid grid-cols-[9.5rem_minmax(0,1fr)_3.6rem] items-center gap-2 text-[12px]"
                >
                  <span className={a.k === 'actual' ? 'font-bold text-ink' : 'text-ink-2'}>
                    {ALT_LABEL[a.k]}
                  </span>
                  <RetBar v={a.ret_pct} max={altMax} />
                  <span
                    className={`text-right tabular-nums font-semibold ${tone(a.ret_pct)}`}
                    title={a.done ? `${a.bars} days` : 'Still open at the last saved bar'}
                  >
                    {pct(a.ret_pct)}
                    {!a.done && '*'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="rounded-xl border border-hairline bg-surface p-3">
          <p className="mb-2 text-[13px] font-bold text-ink">Rules</p>
          <ul className="space-y-1 text-[12.5px]">
            {t.rules.map((r) => (
              <li key={r.key} className="flex items-start gap-2">
                <span
                  className={`mt-0.5 w-4 shrink-0 text-center font-bold ${r.ok == null ? 'text-ink-muted' : r.ok ? 'text-up' : 'text-down'}`}
                >
                  {r.ok == null ? '–' : r.ok ? '✓' : '✗'}
                </span>
                <span className={r.ok == null ? 'text-ink-muted' : 'text-ink-2'}>
                  {r.label}
                  {r.ok === false && r.why && <span className="text-ink-muted"> · {r.why}</span>}
                  {r.ok == null && <span className="text-ink-muted"> · doesn't apply</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div ref={noteBox} className={`rounded-xl border bg-surface p-3 ${review ? 'border-brand ring-2 ring-brand/30' : 'border-hairline'}`}>
        <p className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[13px] font-bold text-ink">
          Your Word on It
          {review && (
            <span className="text-[12px] font-medium text-ink-muted">
              Review {review.at} of {review.total} · pick why you bought, add your setup, then save
            </span>
          )}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <select
            ref={firstField}
            value={reason}
            onChange={(ev) => setReason(ev.target.value)}
            className="rounded-lg border border-hairline bg-page px-2 py-1.5 text-[12.5px] text-ink sm:w-52"
            aria-label="Why you entered"
          >
            <option value="">Why did you buy it?</option>
            {Object.entries(reasons).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            value={setup}
            onChange={(ev) => setSetup(ev.target.value)}
            list={`setups-${t.id}`}
            placeholder="Setup, e.g. MACD + 200 EMA + STOCHRSI"
            aria-label="Your setup"
            className="min-w-0 rounded-lg border border-hairline bg-page px-2.5 py-1.5 text-[12.5px] text-ink sm:w-64"
          />
          <datalist id={`setups-${t.id}`}>
            {setups.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <input
            value={note}
            onChange={(ev) => setNote(ev.target.value)}
            placeholder="What you'd do differently (optional)"
            aria-label="Your note"
            className="min-w-0 flex-1 rounded-lg border border-hairline bg-page px-2.5 py-1.5 text-[12.5px] text-ink sm:min-w-48"
          />
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-brand px-3 py-1.5 text-[12.5px] font-semibold text-page disabled:opacity-60"
          >
            {saving ? 'Saving…' : review ? (review.at < review.total ? 'Save & Next' : 'Save & Finish') : 'Save'}
          </button>
          {review && (
            <button type="button" onClick={review.next}
              className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-muted hover:text-ink">
              {review.at < review.total ? 'Skip →' : 'Finish'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function TradeRow({
  t,
  open,
  onToggle,
  account,
}: {
  t: AutopsyTrade
  open: boolean
  onToggle: () => void
  account: Account
}) {
  const sym = displayCode(t.code)
  return (
    <li
      className={`rounded-xl border bg-surface transition-colors ${open ? 'border-edge' : 'border-hairline hover:border-edge'}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left"
      >
        <TickerLogo symbol={sym} size={30} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[14px] font-bold text-ink">{sym}</span>
            <span className="text-[11.5px] text-ink-muted">
              {day(t.entry_time)} → {day(t.exit_time)} · {t.hold_days ?? '—'}d
              {t.adds > 0 && ` · +${t.adds} add${t.adds > 1 ? 's' : ''}`}
            </span>
            {t.entry && <Chip cls={GRADE[t.entry.grade].cls}>{t.entry.type}</Chip>}
            {t.exit && <Chip cls={exitCls(t.exit.verdict)}>{t.exit.verdict}</Chip>}
            {!t.chart && <Chip cls="border-edge text-ink-muted">Not Graded</Chip>}
            {t.my?.reason && <Chip cls="border-brand/50 text-brand">You: {t.my.reason}</Chip>}
            {t.my?.setup && (
              <Chip cls="max-w-[16rem] truncate border-hairline text-ink-2" title={t.my.setup}>
                {t.my.setup}
              </Chip>
            )}
          </div>
          <p className="mt-0.5 truncate text-[12px] text-ink-2">{t.lesson}</p>
        </div>
        <div className="text-right">
          <p className={`text-[15px] font-bold tabular-nums ${tone(t.ret_pct)}`}>
            {pct(t.ret_pct)}
          </p>
          <p data-money className={`text-[11px] tabular-nums ${tone(t.pnl)}`}>
            {money(t.pnl)}
          </p>
          {t.rule_score != null && (
            <p
              className="text-[10.5px] text-ink-muted"
              title="Share of the trading rules this trade kept"
            >
              Rules {Math.round(t.rule_score * 100)}%
            </p>
          )}
        </div>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <TickerLink code={t.code} account={account} className="text-[12px] text-ink-muted">
            Open {sym}'s stock page →
          </TickerLink>
        </div>
      )}
    </li>
  )
}

/** The one download in Trade Lessons: daily charts for the stocks it could
 *  not grade. Shows the quota cost first (confirm), then progress; when done
 *  the page re-reads and the new trades are graded. */
function MissingCharts({ account, count, onDone }: { account: Account; count: number; onDone: () => void }) {
  const confirm = useConfirm()
  const [job, setJob] = useState<TradeChartsJob | null>(null)
  const [busy, setBusy] = useState(false)
  // pick up a download already running (page reopened mid-way)
  useEffect(() => {
    let live = true
    getTradeCharts(account)
      .then((d) => live && d.job.running && setJob(d.job))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [account])
  useEffect(() => {
    if (!job?.running) return
    const t = window.setTimeout(() => {
      getTradeCharts(account)
        .then((d) => {
          setJob(d.job)
          if (!d.job.running) {
            const ok = d.job.filled.length
            pushToast(
              `Downloaded ${ok} chart${ok === 1 ? '' : 's'}` +
                (d.job.empty.length ? ` · ${d.job.empty.length} had no data (delisted or renamed)` : ''),
            )
            onDone()
          }
        })
        .catch(() => {})
    }, 1500)
    return () => window.clearTimeout(t)
  }, [job, account, onDone])

  const start = async () => {
    setBusy(true)
    try {
      const d = await getTradeCharts(account)
      const q = d.quota
      const yes = await confirm({
        title: 'Download Missing Charts',
        message: (
          <div className="space-y-2 text-[13px]">
            <p>
              Daily charts for {d.codes.length} stock{d.codes.length === 1 ? '' : 's'}, so their trades can be graded.
            </p>
            {q ? (
              <p>
                <b>Uses {q.cost}</b> of the {q.total}-stock moomoo history quota ({q.remain} left this 30 days).
              </p>
            ) : (
              <p className="text-warn">moomoo is offline, so the quota cost can't be checked.</p>
            )}
            <p className="font-mono text-[11.5px] text-ink-muted">{d.codes.map(displayCode).join(' · ')}</p>
          </div>
        ),
        confirmLabel: 'Download',
      })
      if (!yes) return
      setJob(await startTradeCharts(account))
    } catch (e) {
      pushToast(`Could not start the download: ${String((e as Error)?.message ?? e)}`)
    } finally {
      setBusy(false)
    }
  }

  if (job?.running) {
    const pctDone = job.total ? Math.round((job.done / job.total) * 100) : 0
    return (
      <span className="inline-flex items-center gap-2 text-[12px] text-ink-muted" aria-live="polite">
        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-hairline">
          <span className="block h-full rounded-full bg-brand transition-[width]" style={{ width: `${pctDone}%` }} />
        </span>
        Downloading {job.done}/{job.total}
      </span>
    )
  }
  return (
    <button
      type="button"
      disabled={busy}
      onClick={start}
      className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-2 hover:border-edge hover:text-ink disabled:opacity-60"
    >
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
      </svg>
      Download {count} Missing Chart{count === 1 ? '' : 's'}
    </button>
  )
}

/** Recent closed trades still waiting for your reason, and the review run
 *  that walks through them one at a time (Save & Next). */
function ReviewStrip({
  pending,
  queue,
  openId,
  onStart,
  onOpen,
  onStop,
}: {
  pending: AutopsyTrade[]
  queue: string[] | null
  openId: string | null
  onStart: () => void
  onOpen: (id: string) => void
  onStop: () => void
}) {
  if (queue) {
    const at = openId ? queue.indexOf(openId) : -1
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/50 bg-brand/10 px-3 py-2 text-[12.5px]">
        <span className="font-semibold text-ink">Reviewing {at >= 0 ? at + 1 : '–'} of {queue.length}</span>
        <span className="text-ink-2">Write why you bought each one in the highlighted box under its chart.</span>
        <button type="button" onClick={onStop} className="ml-auto font-medium text-ink-muted hover:text-ink">
          Stop
        </button>
      </div>
    )
  }
  if (!pending.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface px-3 py-2 text-[12.5px]">
      <span className="text-ink-2">
        <b className="text-ink">{pending.length}</b> recent trade{pending.length !== 1 ? 's need' : ' needs'} your reason:
      </span>
      {pending.slice(0, 8).map((t) => (
        <button key={t.id} type="button" onClick={() => onOpen(t.id)}
          className={`rounded-md border border-hairline px-1.5 py-0.5 font-semibold hover:border-edge ${t.win ? 'text-up' : 'text-down'}`}>
          {displayCode(t.code)}
        </button>
      ))}
      <button type="button" onClick={onStart}
        className="ml-auto rounded-lg bg-brand px-3 py-1 font-semibold text-page">
        Start Review →
      </button>
    </div>
  )
}

/** Your biggest single wins and losses: what each one did right or wrong
 *  (the app's read of its entry and exit), and a tap opens the trade. */
function BigTrades({ wins, losses, onOpen }: { wins: AutopsyTrade[]; losses: AutopsyTrade[]; onOpen: (id: string) => void }) {
  if (!wins.length && !losses.length) return null
  const col = (title: string, cls: string, rows: AutopsyTrade[]) => (
    <div className="min-w-0">
      <p className={`mb-1.5 text-[12px] font-semibold uppercase tracking-wider ${cls}`}>{title}</p>
      {rows.length ? (
        <ul className="space-y-1">
          {rows.map((t, i) => {
            const why = [t.entry?.type, t.exit?.verdict].filter(Boolean).join(' · ')
            return (
              <li key={t.id}>
                <button type="button" onClick={() => onOpen(t.id)} title="Open this trade below"
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-[12.5px] hover:bg-page/60">
                  <span className="w-3 text-[11px] font-semibold tabular-nums text-ink-muted">{i + 1}</span>
                  <TickerLogo symbol={displayCode(t.code)} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <b className="text-ink">{displayCode(t.code)}</b>
                      <span className="text-[11px] tabular-nums text-ink-muted">{day(t.entry_time)} · {t.hold_days ?? '—'}d</span>
                    </span>
                    {why && <span className="block truncate text-[11px] text-ink-2">{why}</span>}
                  </span>
                  <span className="text-right">
                    <span className={`block text-[14px] font-bold tabular-nums ${tone(t.ret_pct)}`}>{pct(t.ret_pct)}</span>
                    <span data-money className={`block text-[11px] tabular-nums ${tone(t.pnl)}`}>{money(t.pnl)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-[12.5px] text-ink-muted">None yet.</p>
      )}
    </div>
  )
  // how much of the result the top 5 each side carry
  const sumW = wins.reduce((a, t) => a + (t.ret_pct ?? 0), 0)
  const sumL = losses.reduce((a, t) => a + (t.ret_pct ?? 0), 0)
  return (
    <Section
      title="Biggest Wins & Losses"
      info={'Your 5 best and 5 worst single trades, by % (each trade counted at the same size).\nUnder each: the entry and exit the app read off its chart.\nTap one to open it in Every Trade below.'}
    >
      <div className="grid gap-x-8 gap-y-4 @3xl/lessons:grid-cols-2">
        {col('Biggest Wins', 'text-up', wins)}
        {col('Biggest Losses', 'text-down', losses)}
      </div>
      {wins.length > 0 && losses.length > 0 && (
        <p className="mt-3 border-t border-hairline pt-2.5 text-[12px] text-ink-2">
          Your top 5 wins added <b className="text-up">{pct(sumW)}</b> together; your 5 worst losses took <b className="text-down">{pct(sumL)}</b>.{' '}
          {Math.abs(sumL) > sumW * 0.6
            ? 'A few big losses undo much of your best work - cutting them earlier matters more than finding bigger winners.'
            : 'Your big wins clearly outweigh your big losses - keep letting winners run.'}
        </p>
      )}
    </Section>
  )
}

export function TradeLessons({ account, focusId }: { account: Account; focusId?: string }) {
  const { setAccount, realAvailable } = useAccount()
  const [data, setData] = useState<TradeAutopsy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [side, setSide] = useState('all')
  const [tag, setTag] = useState('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const regrade = useCallback(() => setReload((n) => n + 1), [])
  useEffect(() => {
    let live = true
    if (!reload) setData(null)
    setError(null)
    fresh(() => getTradeAutopsy(account))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(String(e?.message ?? e)))
    return () => {
      live = false
    }
  }, [account, reload])

  const trades = useMemo(() => {
    const all = data?.trades ?? []
    return all.filter(
      (t) =>
        (side === 'all' || (side === 'win' ? t.win : !t.win)) &&
        (tag === 'all' || t.tags.includes(tag) || t.my?.reason === tag),
    )
  }, [data, side, tag])
  const pg = usePager(trades, 'lessons.trades', `${account}|${side}|${tag}`)
  // trades closed in the last 2 weeks with no word from you yet - the same
  // list the Daily Review task counts (services/tasks_service._lessons_tasks)
  const pending = useMemo(() => {
    const cut = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10)
    return (data?.trades ?? []).filter((t) => (t.exit_time ?? '').slice(0, 10) >= cut && !t.my).map((t) => t.id)
  }, [data])
  // a review run: the ids fixed when it starts, so saving one keeps the count
  const [queue, setQueue] = useState<string[] | null>(null)
  // a Daily Review link ('#/account/lessons/trade-<id>'): clear the filters,
  // turn to the trade's page, open it and bring it into view
  useEffect(() => {
    const id = focusId?.startsWith('trade-') ? focusId.slice(6) : null
    if (!id || !data) return
    const at = data.trades.findIndex((t) => t.id === id)
    if (at < 0) {
      // an older link without its account: the trade lives on the other one
      const other: Account = account === 'paper' ? 'real' : 'paper'
      if (other === 'paper' || realAvailable) setAccount(other)
      return
    }
    setSide('all')
    setTag('all')
    setOpenId(id)
    // from the Daily Review: walk through every trade still waiting for your word
    if (pending.includes(id)) setQueue([id, ...pending.filter((x) => x !== id)])
    const t = window.setTimeout(() => {
      pg.go(Math.floor(at / pg.size))
      window.setTimeout(() => focusAnchor(`trade-${id}`), 120)
    }, 60)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, data !== null])

  if (error)
    return (
      <p className="rounded-xl border border-down/40 bg-surface p-4 text-[13px] text-down">
        Could not load Trade Lessons: {error}
      </p>
    )
  if (!data)
    return (
      <div className="space-y-3">
        <SkeletonBar className="h-24 w-full" />
        <SkeletonBar className="h-48 w-full" />
      </div>
    )
  const s = data.summary
  if (s.trades === 0)
    return (
      <p className="rounded-xl border border-hairline bg-surface p-5 text-[13px] text-ink-muted">
        No closed trades on this account yet. Each one is graded here once it closes.
      </p>
    )

  const payoff = s.avg_win != null && s.avg_loss ? s.avg_win / Math.abs(s.avg_loss) : null
  const kept = data.trades.flatMap((t) => t.rules.filter((r) => r.ok != null))
  const keptRate = kept.length ? kept.filter((r) => r.ok).length / kept.length : null
  const tagCounts = new Map<string, number>()
  for (const t of data.trades) for (const g of t.tags) tagCounts.set(g, (tagCounts.get(g) ?? 0) + 1)
  const tagOptions = [
    { value: 'all', label: 'All Tags' },
    ...[...tagCounts]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => ({ value: k, label: k, count: n })),
  ]
  const pick = (g: string) => {
    setTag(g)
    setSide('all')
    document
      .getElementById('lessons-trades')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  // one trade opened from a list above: clear the filters, turn to its page
  const openTrade = (id: string) => {
    const at = data.trades.findIndex((t) => t.id === id)
    if (at < 0) return
    setSide('all')
    setTag('all')
    setOpenId(id)
    window.setTimeout(() => {
      pg.go(Math.floor(at / pg.size))
      window.setTimeout(() => focusAnchor(`trade-${id}`), 120)
    }, 60)
  }
  const startReview = (ids: string[]) => {
    if (!ids.length) return
    setQueue(ids)
    openTrade(ids[0])
  }
  const reviewFor = (id: string) => {
    if (!queue) return undefined
    const at = queue.indexOf(id)
    if (at < 0) return undefined
    return {
      at: at + 1,
      total: queue.length,
      next: () => {
        if (at + 1 < queue.length) openTrade(queue[at + 1])
        else {
          setQueue(null)
          setOpenId(null)
          pushToast('Review done - your reasons now feed the lessons above', { tone: 'success' })
        }
      },
    }
  }
  // the single trades that made / cost the most, by % (the same size for every trade)
  const byRet = data.trades.filter((t) => t.ret_pct != null)
  const bigWins = byRet.filter((t) => (t.ret_pct ?? 0) > 0).sort((a, b) => (b.ret_pct ?? 0) - (a.ret_pct ?? 0)).slice(0, 5)
  const bigLosses = byRet.filter((t) => (t.ret_pct ?? 0) < 0).sort((a, b) => (a.ret_pct ?? 0) - (b.ret_pct ?? 0)).slice(0, 5)
  const edge = data.stocks.filter((x) => x.edge)
  const setups = [...new Set(data.trades.map((t) => t.my?.setup).filter((x): x is string => !!x))].sort()
  const avoid = data.stocks.filter(
    (x) => x.trades >= 2 && (x.win_rate ?? 1) <= 0.34 && (x.avg_ret ?? 0) < 0,
  )
  const exitMax = Math.max(1, ...data.exits.map((x) => Math.abs(x.avg_ret ?? 0)))

  return (
    <div data-money-only className="@container/lessons space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[19px] font-bold text-ink">
            Trade Lessons
            <InfoTip
              content={
                'Every closed position, graded from its own daily chart.\n**Position**: first buy to flat again, adds and trims included.\n**Entry**: a setup (strategy signal, pullback, breakout) or a chase / falling knife / against the trend.\n**Exit**: too early, gave back, winner turned loser, held too long, shaken out or a good exit.\n**Evidence**: each lesson shows how trades with that tag did against the rest, so a rule earns its place.\nRead from saved prices only - no download.'
              }
            />
          </h2>
          <p className="text-[12.5px] text-ink-muted">
            {s.trades} closed positions · {data.graded} graded from the chart
            {data.ungraded_codes.length > 0 &&
              ` · ${data.ungraded_codes.length} stocks have no saved chart yet`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.ungraded_codes.length > 0 && (
            <MissingCharts account={account} count={data.ungraded_codes.length} onDone={regrade} />
          )}
          <a
            href={tradeExportUrl(account)}
            download
            title="Every trade in your old journal layout: one sheet per year, live formulas, plus the position-size calculator"
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-2 hover:border-edge hover:text-ink"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-up" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M3 9h18M3 15h18M9 3v18" />
            </svg>
            Export to Excel
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 @2xl/lessons:grid-cols-3 @5xl/lessons:grid-cols-6">
        <StatTile
          dense
          money={false}
          label="Win Rate"
          value={rate(s.win_rate)}
          hint={`${s.wins} won of ${s.trades}`}
        />
        <StatTile dense money={false} label="Avg Win" value={pct(s.avg_win)} tone="up" />
        <StatTile dense money={false} label="Avg Loss" value={pct(s.avg_loss)} tone="down" />
        <StatTile
          dense
          money={false}
          label="Payoff"
          value={payoff == null ? '—' : `${payoff.toFixed(2)}×`}
          info="Average win ÷ average loss. Above 1 means a win pays more than a loss costs."
        />
        <StatTile
          dense
          money={false}
          label="Rules Kept"
          value={rate(keptRate)}
          info="Share of the rule checks kept across every trade (rules that don't apply to a trade are skipped)."
        />
        <StatTile
          dense
          label="Realized P&L"
          value={money(s.pnl)}
          tone={(s.pnl ?? 0) >= 0 ? 'up' : 'down'}
          hint={`${pct(s.avg_ret)} per trade`}
        />
      </div>

      <div className="grid gap-4 @4xl/lessons:grid-cols-2">
        <Section
          title="Fix These"
          info="The mistakes that cost the most, summed over every trade they appear in. Click one to see those trades."
        >
          {data.leaks.length ? (
            <div className="space-y-2">
              {data.leaks.slice(0, 4).map((e) => (
                <LessonCard key={e.key} e={e} bad onPick={pick} />
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-ink-muted">No costly mistake stands out yet.</p>
          )}
        </Section>
        <Section
          title="Keep Doing"
          info="The habits behind your best results (3+ trades, positive average). Click one to see those trades."
        >
          {data.strengths.length ? (
            <div className="space-y-2">
              {data.strengths.slice(0, 4).map((e) => (
                <LessonCard key={e.key} e={e} bad={false} onPick={pick} />
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-ink-muted">
              Not enough trades to call a strength yet.
            </p>
          )}
        </Section>
      </div>

      {data.stop_study && <StopStudy s={data.stop_study} />}

      <RulesPanel data={data} />

      <div className="grid gap-4 @4xl/lessons:grid-cols-2">
        <Section
          title="Other Exits on Your Entries"
          info={
            'Your actual exits against four standard ones, each run from the same buy day and price on every graded trade.\nIt answers: would a trailing stop or a fixed target have done better than what you did?'
          }
        >
          <div className="space-y-2">
            {data.exits.map((x) => (
              <div
                key={x.key}
                className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3.8rem] items-center gap-2 text-[12.5px]"
              >
                <span className={x.key === 'actual' ? 'font-bold text-ink' : 'text-ink-2'}>
                  {x.label}
                </span>
                <RetBar v={x.avg_ret} max={exitMax} />
                <span className={`text-right tabular-nums font-semibold ${tone(x.avg_ret)}`}>
                  {pct(x.avg_ret, 2)}
                </span>
              </div>
            ))}
            {(() => {
              const me = data.exits.find((x) => x.key === 'actual')
              const best = [...data.exits]
                .filter((x) => x.key !== 'actual')
                .sort((a, b) => (b.avg_ret ?? -99) - (a.avg_ret ?? -99))[0]
              if (!me || !best || me.avg_ret == null || best.avg_ret == null) return null
              return (
                <p className="pt-1 text-[12px] text-ink-muted">
                  {me.avg_ret >= best.avg_ret
                    ? `Your own exits beat every standard one (best: ${best.label}, ${pct(best.avg_ret, 2)} a trade) - your exit judgement is an asset.`
                    : `${best.label} would have made ${pct(best.avg_ret - me.avg_ret, 2)} more a trade than your exits.`}{' '}
                  Average per trade over {me.trades} graded trades.
                </p>
              )
            })()}
          </div>
        </Section>
        <Section
          title="Hold Time"
          info="How long you held, and how it went. Short holds that lose point to impatient exits."
        >
          <StatsTable
            rows={['Same Day', '1-5 Days', '1-4 Weeks', 'Over a Month']
              .map((k) => data.by_hold.find((h) => h.key === k))
              .filter((h): h is AutopsyStats => !!h)}
            label="Held"
          />
          {data.by_reason.length > 0 && (
            <>
              <p className="mb-1.5 mt-4 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
                By Your Stated Reason
              </p>
              <StatsTable rows={data.by_reason} label="Reason" />
            </>
          )}
        </Section>
      </div>

      <div className="grid gap-4 @4xl/lessons:grid-cols-2">
        <Section title="Entries" info="How each kind of entry worked out.">
          <StatsTable
            rows={data.by_entry}
            label="Entry"
            chip={(k) =>
              GRADE[data.trades.find((t) => t.entry?.type === k)?.entry?.grade ?? 'fair'].cls
            }
          />
        </Section>
        <Section title="Exits" info="How each kind of exit worked out.">
          <StatsTable rows={data.by_exit} label="Exit" chip={exitCls} />
        </Section>
      </div>

      <div>
        <Section
          title="Your Best Stocks"
          info={
            'Stocks you trade well: 3+ closed trades, 60%+ won and a positive average.\nWhen one of these flashes a signal, look at it first.'
          }
        >
          <div className="grid gap-x-8 gap-y-4 @3xl/lessons:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider text-up">
                Trade These First
              </p>
              {edge.length ? (
                <ul className="space-y-1.5">
                  {edge.map((x) => (
                    <li key={x.key} className="flex items-center gap-2.5 text-[12.5px]">
                      <TickerLogo symbol={displayCode(x.key)} size={24} />
                      <TickerLink
                        code={x.key}
                        account={account}
                        className="w-16 font-bold text-ink"
                      >
                        {displayCode(x.key)}
                      </TickerLink>
                      <span className="text-ink-muted">
                        {x.trades} trades · {rate(x.win_rate)} won
                      </span>
                      <span className={`ml-auto tabular-nums font-semibold ${tone(x.avg_ret)}`}>
                        {pct(x.avg_ret)} avg
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] text-ink-muted">
                  No stock has 3+ trades with a 60% win rate yet.
                </p>
              )}
            </div>
            {avoid.length > 0 && (
              <div className="min-w-0">
                <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider text-down">
                  Stocks That Keep Costing You
                </p>
                <ul className="space-y-1.5">
                  {avoid.slice(0, 5).map((x) => (
                    <li key={x.key} className="flex items-center gap-2.5 text-[12.5px]">
                      <TickerLogo symbol={displayCode(x.key)} size={24} />
                      <TickerLink
                        code={x.key}
                        account={account}
                        className="w-16 font-bold text-ink"
                      >
                        {displayCode(x.key)}
                      </TickerLink>
                      <span className="text-ink-muted">
                        {x.trades} trades · {rate(x.win_rate)} won
                      </span>
                      <span className={`ml-auto tabular-nums font-semibold ${tone(x.avg_ret)}`}>
                        {pct(x.avg_ret)} avg
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Section>
      </div>

      <BigTrades wins={bigWins} losses={bigLosses} onOpen={openTrade} />

      <section id="lessons-trades" ref={pg.top} className="ui-rise scroll-mt-28 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-[15px] font-bold text-ink">Every Trade</h3>
          <FilterPills
            label="Result"
            value={side}
            onChange={setSide}
            dropdown={false}
            options={[
              { value: 'all', label: 'All', count: data.trades.length },
              { value: 'win', label: 'Wins', count: data.trades.filter((t) => t.win).length },
              { value: 'loss', label: 'Losses', count: data.trades.filter((t) => !t.win).length },
            ]}
          />
          <FilterPills label="Tag" value={tag} onChange={setTag} options={tagOptions} dropdown />
        </div>
        <ReviewStrip
          pending={pending.map((id) => data.trades.find((t) => t.id === id)).filter((t): t is AutopsyTrade => !!t)}
          queue={queue}
          openId={openId}
          onStart={() => startReview(pending)}
          onOpen={openTrade}
          onStop={() => setQueue(null)}
        />
        <ul className="space-y-2">
          {pg.rows.map((t) => (
            <div key={t.id} id={`trade-${t.id}`} className="scroll-mt-28">
              <TradeRow
                t={t}
                account={account}
                open={openId === t.id}
                onToggle={() => setOpenId(openId === t.id ? null : t.id)}
              />
              {openId === t.id && (
                <TradeDetail
                  t={t}
                  account={account}
                  reasons={data.reasons}
                  setups={setups}
                  review={reviewFor(t.id)}
                  onSaved={(id, n) =>
                    setData((d) =>
                      d
                        ? { ...d, trades: d.trades.map((x) => (x.id === id ? { ...x, my: n } : x)) }
                        : d,
                    )
                  }
                />
              )}
            </div>
          ))}
        </ul>
        {trades.length === 0 && (
          <p className="text-[12.5px] text-ink-muted">No trades match these filters.</p>
        )}
        <Pager p={pg} />
      </section>
    </div>
  )
}
