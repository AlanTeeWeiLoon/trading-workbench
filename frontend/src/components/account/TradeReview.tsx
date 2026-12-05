import { useEffect, useState } from 'react'
import { planLabel, strategyLabel } from '../../lib/trackable'
import { getTradeReview, patchOrderPlan } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode, money } from '../../lib/format'
import { pushToast } from '../../lib/toast'
import type { Account, ReviewGroup, ReviewTrade, TradeReview as Review } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { FilterPills } from '../ui/FilterPills'
import { Pager, usePager } from '../ui/Pager'
import { InfoTip } from '../ui/Tooltip'
import { useSortBy } from '../../hooks/useSortBy'
import { SortTh } from '../ui/SortTh'
import { GoLink } from '../ui/GoLink'

/* Trade Review (roadmap T5): closed paper round trips against the plan written
 * when each was opened (the trade journal). R needs a planned stop, so trades
 * placed before the journal existed show P&L and % excursions only. */

const ADHERENCE: Record<string, { label: string; cls: string; tip: string }> = {
  target: { label: 'Hit Target', cls: 'border-up/50 text-up', tip: 'Exited at the planned target' },
  stop: { label: 'At Stop', cls: 'border-edge text-ink-2', tip: 'Exited at the planned stop — the plan worked as a plan' },
  past_stop: { label: 'Past Stop', cls: 'border-down/50 text-down', tip: 'Exited beyond the planned stop — the stop was not honoured' },
  early: { label: 'Early', cls: 'border-warn/50 text-warn', tip: 'Closed between the stop and the target' },
  no_plan: { label: 'No Plan', cls: 'border-edge text-ink-muted', tip: 'No planned stop in the journal (or placed before it existed)' },
}

const GROUPS = [
  ['by_strategy', 'Strategy'],
  ['by_source', 'Source'],
  ['by_tag', 'Tag'],
  ['by_adherence', 'Plan'],
  ['by_hold', 'Hold'],
  ['by_weekday', 'Weekday'],
] as const

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const rFmt = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)

function Curve({ review }: { review: Review }) {
  const useR = review.summary.r_trades > 0
  const pts = review.curve.map((p) => (useR ? p.cum_r : p.cum_pnl))
  const [hover, setHover] = useState<number | null>(null)
  if (pts.length < 2) return null
  const fmt = (v: number) => (useR ? rFmt(v) : money(v))
  const lo = Math.min(0, ...pts)
  const hi = Math.max(0, ...pts)
  const span = hi - lo || 1
  const W = 600
  const H = 160
  const x = (i: number) => (i / (pts.length - 1)) * W
  const y = (v: number) => 6 + ((hi - v) / span) * (H - 12)
  const last = pts[pts.length - 1]
  const up = last >= 0
  const line = pts.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const area = `0,${y(0)} ${line} ${W},${y(0)}`
  const peak = Math.max(...pts)
  const shown = hover ?? pts.length - 1
  const color = up ? 'var(--color-up)' : 'var(--color-down)'
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1))
    setHover(Math.max(0, Math.min(pts.length - 1, i)))
  }
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-hairline bg-page/40 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Cumulative {useR ? 'R' : 'P&L'}</span>
        <span className="text-[11px] text-ink-muted">
          {hover != null ? review.curve[hover].date : `${review.curve[0].date} → ${review.curve[pts.length - 1].date}`}
        </span>
      </div>
      <div className="mt-0.5 flex items-baseline gap-2">
        <span className={`text-xl font-semibold tabular-nums ${pts[shown] >= 0 ? 'text-up' : 'text-down'}`}>{fmt(pts[shown])}</span>
        {hover == null && peak > last && (
          <span className="text-[11px] text-ink-muted">
            peak <span className="tabular-nums text-ink-2">{fmt(peak)}</span>
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="mt-2 h-36 w-full flex-1 touch-none md:h-auto md:min-h-[9rem]"
        aria-label={`Cumulative ${useR ? 'R' : 'P&L'}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="tr-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <polygon points={area} fill="url(#tr-fill)" />
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-edge" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        <polyline points={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {hover != null && (
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="stroke-ink-muted" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  )
}

type TradeCol = 'closed' | 'ticker' | 'entry' | 'pnl' | 'r' | 'plan' | 'mae'
const NO_TRADES: ReviewTrade[] = []
const TRADE_COLS: Record<TradeCol, (t: ReviewTrade) => number | string | null> = {
  closed: (t) => t.exit_time ?? null,
  ticker: (t) => displayCode(t.code),
  entry: (t) => t.entry_price,
  pnl: (t) => t.pnl,
  r: (t) => t.r ?? null,
  plan: (t) => (ADHERENCE[t.adherence] ?? ADHERENCE.no_plan).label,
  mae: (t) => t.mae ?? null,
}

function GroupTable({ rows, showBacktest }: { rows: ReviewGroup[]; showBacktest: boolean }) {
  const sort = useSortBy(rows, {
    name: (g) => ADHERENCE[g.key]?.label ?? g.key,
    trades: (g) => g.trades,
    win: (g) => g.win_rate,
    backtest: (g) => g.backtest_win_rate,
    r: (g) => g.avg_r,
    pnl: (g) => g.total_pnl,
  })
  if (rows.length === 0) return <p className="px-1 py-3 text-sm text-ink-muted">Nothing to group yet.</p>
  const th = 'px-1.5 py-1.5 font-medium md:px-2'
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px] tabular-nums md:text-sm">
        <thead>
          <tr className="whitespace-nowrap text-[11px] text-ink-muted md:text-xs">
            <SortTh label="Group" k="name" sort={sort} className={`${th} text-left`} />
            <SortTh label="Trades" k="trades" sort={sort} align="right" className={`${th} text-right`} />
            <SortTh label="Win %" k="win" sort={sort} align="right" className={`${th} text-right`} />
            {showBacktest && <SortTh label="Backtest" k="backtest" sort={sort} align="right" className="hidden px-2 py-1.5 text-right font-medium md:table-cell" />}
            <SortTh label="Avg R" k="r" sort={sort} align="right" className={`${th} text-right`} />
            <SortTh label="P&L" k="pnl" sort={sort} align="right" className={`${th} text-right`} />
          </tr>
        </thead>
        <tbody>
          {sort.sorted.map((g) => (
            <tr key={g.key} className="border-t border-hairline">
              <td className="px-1.5 py-1.5 text-ink md:px-2">{ADHERENCE[g.key]?.label ?? strategyLabel(g.key)}</td>
              <td className="px-1.5 py-1.5 text-right md:px-2">{g.trades}</td>
              <td className="px-1.5 py-1.5 text-right md:px-2">{pct(g.win_rate)}</td>
              {showBacktest && (
                <td
                  className="hidden px-2 py-1.5 text-right text-ink-muted md:table-cell"
                  title="Measured backtest win rate for this strategy (long, all timeframes)"
                >
                  {pct(g.backtest_win_rate)}
                </td>
              )}
              <td className="px-1.5 py-1.5 text-right md:px-2" title={`${g.r_trades} of ${g.trades} had a planned stop`}>
                {rFmt(g.avg_r)}
              </td>
              <td className={`px-1.5 py-1.5 text-right md:px-2 ${g.total_pnl >= 0 ? 'text-up' : 'text-down'}`}>{money(g.total_pnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NoteCell({ t, onSaved }: { t: ReviewTrade; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(t.note ?? '')
  if (!t.entry_order_id || t.adherence === 'no_plan' && !t.source) return <span className="text-ink-muted">—</span>
  if (!editing)
    return (
      <button type="button" onClick={() => setEditing(true)} className="max-w-[220px] cursor-pointer truncate text-left text-ink-2 hover:text-ink" title={t.note ?? 'Add a lesson / note'}>
        {t.note || <span className="text-ink-muted">+ note</span>}
      </button>
    )
  return (
    <span className="flex gap-1">
      <input value={v} onChange={(e) => setV(e.target.value)} className="w-44 rounded border border-edge bg-page px-1.5 py-0.5 text-xs text-ink" />
      <button
        type="button"
        className="cursor-pointer rounded border border-up/50 px-1.5 text-[11px] text-up"
        onClick={async () => {
          try {
            await patchOrderPlan(t.entry_order_id as string, { note: v })
            setEditing(false)
            onSaved()
          } catch (e) {
            pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
          }
        }}
      >
        Save
      </button>
    </span>
  )
}

export function TradeReview({ account }: { account: Account }) {
  const [review, setReview] = useState<Review | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<(typeof GROUPS)[number][0]>('by_strategy')
  const [tick, setTick] = useState(0)
  const tsort = useSortBy(review?.trades ?? NO_TRADES, TRADE_COLS)
  const pg = usePager(tsort.sorted, 'review.trades', account)
  useEffect(() => {
    let alive = true
    getTradeReview(account)
      .then((r) => alive && setReview(r))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [account, tick])

  return (
    <section className="space-y-3 rounded-xl border border-hairline bg-surface p-4">
      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
        Trade Review
        {(review?.trades.length ?? 0) > 0 && (<InfoTip content="Closed round trips (FIFO) joined to the plan written when each was opened — realized R needs a planned stop. MAE / MFE are the worst / best move during the hold, from cached daily bars. Trades placed before the trade journal existed show P&L only." />)}
      </h3>
      {err ? (
        <p className="text-sm text-ink-muted">Review unavailable: {err}</p>
      ) : !review ? (
        <SkeletonBar className="h-28 w-full" />
      ) : review.summary.trades === 0 ? (
        <p className="text-sm text-ink-muted">No closed trades yet — the review fills in as positions close.</p>
      ) : (
        <>
          {/* Chart on the left, the stat cards on the right (stacked on a phone). */}
          <div className={review.curve.length >= 2 ? 'grid gap-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]' : ''}>
          <Curve review={review} />
          {/* no curve yet (under 2 closed trades): the cards take the full width */}
          <div
            className={`grid gap-2 md:gap-3 ${
              review.curve.length >= 2 ? 'grid-cols-2 [&>*:last-child]:col-span-2' : 'grid-cols-2 md:grid-cols-5 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1'
            }`}
          >
            <StatTile label="Closed Trades" value={String(review.summary.trades)} dense />
            <StatTile label="Win Rate" value={pct(review.summary.win_rate)} hint={`${review.summary.wins} wins`} dense />
            <StatTile label="Avg R" value={rFmt(review.summary.avg_r)} hint={`${review.summary.r_trades} with a planned stop`} dense />
            <StatTile
              label="Total P&L"
              value={money(review.summary.total_pnl)}
              tone={review.summary.total_pnl > 0 ? 'up' : review.summary.total_pnl < 0 ? 'down' : 'neutral'}
              dense
            />
            <StatTile
              label="Plan Followed"
              value={review.planned_trades ? `${review.followed_plan}/${review.planned_trades}` : '—'}
              hint="exited at the target or stop"
              dense
            />
          </div>
          </div>
          <FilterPills
            label="Group by"
            value={tab}
            onChange={(v) => setTab(v as (typeof GROUPS)[number][0])}
            options={GROUPS.map(([k, label]) => ({ value: k, label }))}
          />
          <GroupTable rows={review[tab]} showBacktest={tab === 'by_strategy'} />
          {/* Phones: one compact card per trade instead of an 8-column table. */}
          <div ref={pg.top} />
          <label className="flex items-center gap-2 text-[11px] text-ink-muted md:hidden">
            Sort
            <select
              value={tsort.key ? `${tsort.key}:${tsort.dir}` : ''}
              onChange={(e) => {
                const [k, d] = e.target.value.split(':') as [TradeCol | '', 'asc' | 'desc']
                tsort.set(k || null, d)
              }}
              className="rounded-md border border-edge bg-page px-2 py-1 text-[12px] text-ink"
            >
              <option value="">Newest first</option>
              <option value="pnl:desc">P&amp;L · best first</option>
              <option value="pnl:asc">P&amp;L · worst first</option>
              <option value="r:desc">R · best first</option>
              <option value="ticker:asc">Ticker A → Z</option>
              <option value="closed:asc">Oldest first</option>
            </select>
          </label>
          <ul className="divide-y divide-hairline md:hidden">
            {pg.rows.map((t, i) => {
              const a = ADHERENCE[t.adherence] ?? ADHERENCE.no_plan
              const u = t.excursion_unit === 'R' ? 'R' : '%'
              return (
                <li key={`${t.entry_order_id}-${t.exit_order_id}-${i}`} className="space-y-0.5 py-2 text-[12px] tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <a href={stockHref(t.code, account)} className="text-[13.5px] font-semibold text-ink ticker-link">
                      {displayCode(t.code)}
                    </a>
                    <span className={`text-[10px] font-bold ${t.direction === 'LONG' ? 'text-up' : 'text-down'}`}>{t.direction}</span>
                    <span className="text-ink-muted">×{t.qty}</span>
                    <span title={a.tip} className={`rounded-full border px-1.5 py-px text-[10px] font-semibold ${a.cls}`}>{a.label}</span>
                    <span className={`ml-auto font-semibold ${t.pnl >= 0 ? 'text-up' : 'text-down'}`}>{money(t.pnl)}</span>
                    <span className="w-12 text-right text-ink-2">{rFmt(t.r)}</span>
                  </div>
                  <div className="flex flex-wrap gap-x-2 text-[11px] text-ink-muted">
                    <span>{(t.exit_time ?? '').slice(0, 10)}</span>
                    <span>
                      {money(t.entry_price)} → {money(t.exit_price)}
                    </span>
                    {t.mae != null && (
                      <span title="Worst move against / best move for, during the hold">
                        {t.mae}
                        {u} / +{t.mfe}
                        {u}
                      </span>
                    )}
                    {t.strategy_id && <span>{strategyLabel(t.strategy_id)}</span>}
                  </div>
                  <NoteCell t={t} onSaved={() => setTick((n) => n + 1)} />
                </li>
              )
            })}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-[12.5px] tabular-nums">
              <thead>
                <tr className="text-xs text-ink-muted">
                  <SortTh label="Closed" k="closed" sort={tsort} className="px-2 py-1.5 text-left font-medium" />
                  <SortTh label="Ticker" k="ticker" sort={tsort} className="px-2 py-1.5 text-left font-medium" />
                  <SortTh label="Entry → Exit" k="entry" sort={tsort} align="right" className="px-2 py-1.5 text-right font-medium" title="Sort by entry price" />
                  <SortTh label="P&L" k="pnl" sort={tsort} align="right" className="px-2 py-1.5 text-right font-medium" />
                  <SortTh label="R" k="r" sort={tsort} align="right" className="px-2 py-1.5 text-right font-medium" />
                  <SortTh label="Plan" k="plan" sort={tsort} className="px-2 py-1.5 text-left font-medium" />
                  <SortTh label="MAE / MFE" k="mae" sort={tsort} align="right" className="px-2 py-1.5 text-right font-medium" title="Worst move against / best move for, during the hold — sorts by the worst move" />
                  <th className="px-2 py-1.5 text-left font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((t, i) => {
                  const a = ADHERENCE[t.adherence] ?? ADHERENCE.no_plan
                  return (
                    <tr key={`${t.entry_order_id}-${t.exit_order_id}-${i}`} className="border-t border-hairline">
                      <td className="px-2 py-1.5 text-ink-muted">{(t.exit_time ?? '').slice(0, 10)}</td>
                      <td className="px-2 py-1.5">
                        <a href={stockHref(t.code, account)} className="font-semibold text-ink ticker-link">
                          {displayCode(t.code)}
                        </a>
                        <span className={`ml-1.5 text-[10.5px] font-bold ${t.direction === 'LONG' ? 'text-up' : 'text-down'}`}>{t.direction}</span>
                        <span className="ml-1 text-ink-muted">×{t.qty}</span>
                      </td>
                      <td className="px-2 py-1.5 text-right text-ink-2">
                        {money(t.entry_price)} → {money(t.exit_price)}
                        {t.slippage_pct != null && Math.abs(t.slippage_pct) >= 0.05 && (
                          <span className={`ml-1 text-[10.5px] ${t.slippage_pct > 0 ? 'text-down' : 'text-up'}`} title="Fill vs the planned entry">
                            {t.slippage_pct > 0 ? '+' : ''}
                            {t.slippage_pct.toFixed(2)}%
                          </span>
                        )}
                      </td>
                      <td className={`px-2 py-1.5 text-right font-semibold ${t.pnl >= 0 ? 'text-up' : 'text-down'}`}>{money(t.pnl)}</td>
                      <td className="px-2 py-1.5 text-right">{rFmt(t.r)}</td>
                      <td className="px-2 py-1.5">
                        <span title={a.tip} className={`rounded-full border px-1.5 py-px text-[10.5px] font-semibold ${a.cls}`}>
                          {a.label}
                        </span>
                        {(t.strategy_id || t.source) && (
                          <span className="ml-1 text-[11px] text-ink-muted">{planLabel({ strategy_id: t.strategy_id, source: t.source })}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right text-ink-2">
                        {t.mae == null ? '—' : `${t.mae}${t.excursion_unit === 'R' ? 'R' : '%'} / +${t.mfe}${t.excursion_unit === 'R' ? 'R' : '%'}`}
                      </td>
                      <td className="px-2 py-1.5">
                        <NoteCell t={t} onSaved={() => setTick((n) => n + 1)} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager p={pg} />
        </>
      )}
    </section>
  )
}

/** The stock page's slice of the Trade Review: this ticker's closed trades
 *  against their plans — R, win rate, plan followed, and the last few trades
 *  with an editable note. Renders nothing until a trade in it has closed. */
export function StockTradeReview({ code, account }: { code: string; account: Account }) {
  const [review, setReview] = useState<Review | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    getTradeReview(account, code)
      .then((r) => alive && setReview(r))
      .catch(() => alive && setReview(null))
    return () => {
      alive = false
    }
  }, [account, code, tick])
  if (!review || review.summary.trades === 0) return null
  const s = review.summary
  return (
    <div className="rounded-xl border border-hairline bg-surface p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Trade Review · {displayCode(code)}</h4>
        <span className="text-[12px] tabular-nums text-ink-2">
          {s.trades} trade{s.trades === 1 ? '' : 's'} · {pct(s.win_rate)} win · avg {rFmt(s.avg_r)}
          {review.planned_trades > 0 && ` · plan followed ${review.followed_plan}/${review.planned_trades}`}
          {' · '}
          <span className={s.total_pnl >= 0 ? 'text-up' : 'text-down'}>{money(s.total_pnl)}</span>
        </span>
        <GoLink href="#/account" className="ml-auto">
          Full Review
        </GoLink>
      </div>
      <ul className="divide-y divide-hairline text-[12.5px] tabular-nums">
        {review.trades.slice(0, 5).map((t, i) => {
          const a = ADHERENCE[t.adherence] ?? ADHERENCE.no_plan
          return (
            <li key={`${t.entry_order_id}-${t.exit_order_id}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="text-ink-muted">{(t.exit_time ?? '').slice(0, 10)}</span>
              <span className={`text-[10.5px] font-bold ${t.direction === 'LONG' ? 'text-up' : 'text-down'}`}>{t.direction}</span>
              <span className="text-ink-2">
                {t.qty} · {money(t.entry_price)} → {money(t.exit_price)}
              </span>
              <span className={`font-semibold ${t.pnl >= 0 ? 'text-up' : 'text-down'}`}>{money(t.pnl)}</span>
              <span>{rFmt(t.r)}</span>
              <span title={a.tip} className={`rounded-full border px-1.5 py-px text-[10.5px] font-semibold ${a.cls}`}>
                {a.label}
              </span>
              {t.mae != null && (
                <span className="text-ink-muted" title="Worst move against / best move for, during the hold">
                  {t.mae}
                  {t.excursion_unit} / +{t.mfe}
                  {t.excursion_unit}
                </span>
              )}
              <span className="ml-auto">
                <NoteCell t={t} onSaved={() => setTick((n) => n + 1)} />
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
