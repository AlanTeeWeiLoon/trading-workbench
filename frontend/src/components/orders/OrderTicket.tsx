import { useEffect, useRef, useState } from 'react'
import { atr } from '../../lib/positionSize'
import { QuickTradeBar, presetLevels, useQuickPresets, type QuickPreset } from './QuickTrade'
import { usePolling } from '../../hooks/usePolling'
import { QUOTE_POLL } from '../../lib/marketClock'
import { pickExtendedHours } from '../ui/ExtendedHours'
import {
  getAccountSummary,
  getCandles,
  getMaxTradeQty,
  getOpenOrders,
  addTradeChance,
  createManagedExit,
  getEarnings,
  getPositions,
  getQuotes,
  placePaperOrder,
} from '../../api/client'
import { usePersistentState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { MaxTradeQty, OrderSource, PaperOrderOut, Quote, TradeChanceIn } from '../../types'
import { Modal } from '../ui/Modal'
import { FloatingPanel } from '../ui/FloatingPanel'
import { onTicketNudge, setTicketDraft } from '../../lib/orderTicket'
import { ORDERS_CHANGED } from './OrderWatcher'
import { planLabel } from '../../lib/trackable'
import {
  EXITS_CHANGED,
  TRAIL_RECOMMENDED,
  TrailFields,
  earningsWarning,
  trailBody,
  trailUsable,
  tradingDaysAhead,
  type TrailDraft,
} from './ManagedExits'

/* The one paper order ticket (roadmap T0), used by every place that can trade:
 * signal cards, the stock page, and later positions / suggestions / alerts.
 *
 * Always the PAPER account — POST /order is hardlocked to SIMULATE on the
 * server and echoes the env back, which the success toast shows. Paper accepts
 * LIMIT and MARKET only (no stop orders), DAY only and regular hours only, so
 * the ticket sends the entry and says so; the stop and target it shows are for
 * sizing and for the 🔔 alerts.
 *
 * Sizing: by RISK when a stop is known (a stop-out loses $risk), else by $
 * AMOUNT, or a share count typed directly; the % chips take a share of what
 * moomoo says the account can buy (or sell) at this price. */

export type TicketPlan = {
  long: boolean
  entry: number
  stop: number | null
  target: number | null
  targetR?: number
}

type SizeMode = 'risk' | 'amount' | 'shares'

const fmtPx = (v: number) => (v >= 1000 ? v.toFixed(1) : v.toFixed(2))

/** The journal note a signal-sourced ticket opens with, so the trade records
 *  which setup it followed even when nothing is typed (still editable), e.g.
 *  "Force Strike · Daily signal: entry 508.58, stop 402.10, target 721.54 (2.0R)". */
function signalNote(
  p: { strategy_id?: string | null; timeframe?: string | null; source?: string | null },
  plan: { long: boolean; entry: number; stop?: number | null; target?: number | null } | null | undefined,
): string {
  if (p.source !== 'signal' && !p.strategy_id) return ''
  const head = `${planLabel(p)} signal`
  if (!plan) return head
  const parts = [`entry ${fmtPx(plan.entry)}`]
  if (plan.stop != null) parts.push(`stop ${fmtPx(plan.stop)}`)
  if (plan.target != null) {
    const risk = Math.abs(plan.entry - (plan.stop ?? plan.entry))
    const r = risk > 0 ? Math.abs(plan.target - plan.entry) / risk : null
    parts.push(`target ${fmtPx(plan.target)}${r != null ? ` (${r.toFixed(1)}R)` : ''}`)
  }
  return `${head}: ${parts.join(', ')}`
}

/** Shares that lose `risk` dollars if the stop is hit. */
export const sharesForRisk = (risk: number, entry: number, stop: number) => {
  const perShare = Math.abs(entry - stop)
  return perShare > 0 ? Math.max(0, Math.floor(risk / perShare)) : 0
}

/** Where the stock trades now, pinned under the ticket's header: last price
 *  (or last close), any pre-market / after-hours print, and the previous
 *  close. Read-only. Polls only while the ticket is open (it mounts with it). */
function PriceBar({
  code,
  onQuote,
}: {
  code: string
  onQuote: (q: Quote | null) => void
}) {
  const res = usePolling(() => getQuotes([code]).then((q) => q[0] ?? null), QUOTE_POLL, [code])
  const q = res.data
  useEffect(() => {
    onQuote(q ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])
  const open = code.startsWith('US.') ? usSession() === 'open' : true
  if (!q?.last_price) {
    return (
      <div className="text-[11.5px] text-ink-muted">
        {res.error ? "Couldn't read the live price, check the chart before you set the limit." : 'Reading the live price…'}
      </div>
    )
  }
  const ext = pickExtendedHours(q)
  const pct = (v: number | null | undefined) => (v == null ? null : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`)
  const pill = (v: number | null | undefined) =>
    v == null ? null : (
      <span className={`rounded-md px-1.5 py-px text-[10.5px] font-semibold tabular-nums ${v >= 0 ? 'bg-up/15 text-up' : 'bg-down/15 text-down'}`}>
        {v >= 0 ? '↗' : '↘'} {pct(v)}
      </span>
    )
  const cell = 'flex min-w-0 items-center gap-1.5 px-1 py-0.5'
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11.5px]">
      <span className={cell} title={open ? 'Live price' : 'Regular-session close'}>
        <span className="text-ink-muted">{open ? 'Last' : 'Close'}</span>
        <span className="text-[13px] font-bold tabular-nums text-ink">${fmtPx(q.last_price)}</span>
        {pill(q.change_pct)}
      </span>
      {ext && (
        <span className={cell} title={`${ext.full} print. Paper only fills in the regular session, so this is a guide to where it may open.`}>
          <span className="text-ink-muted">
            {ext.icon} {ext.label === 'Pre-mkt' ? 'Pre' : 'After'}
          </span>
          <span className="text-[13px] font-bold tabular-nums text-ink">${fmtPx(ext.price)}</span>
          {pill(ext.changePct)}
        </span>
      )}
      {q.prev_close != null && (
        <span className={`${cell} ml-auto`} title="The regular close the day before">
          <span className="text-ink-muted">Prev Close</span>
          <span className="font-semibold tabular-nums text-ink-2">${fmtPx(q.prev_close)}</span>
        </span>
      )}
    </div>
  )
}

/** A folded section of the ticket: one summary line, opens to its controls. */
function Fold({
  open,
  onToggle,
  icon,
  title,
  on,
  summary,
  children,
}: {
  open: boolean
  onToggle: () => void
  icon: string
  title: string
  on: boolean
  summary: string
  children: React.ReactNode
}) {
  return (
    <div className="bg-page/30">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left hover:bg-page/50">
        <span aria-hidden className="text-[13px]">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
            {title}
            {on && <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-label="on" />}
          </span>
          {!open && <span className="block truncate text-[10.5px] text-ink-muted">{summary}</span>}
        </span>
        <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </div>
  )
}

/** US regular session (9:30–16:00 New York, Mon–Fri). Holidays aren't known
 *  here, so a holiday reads as open — the guard is a nudge, not a gate. */
export function usSession(now = new Date()): 'open' | 'weekday-closed' | 'weekend' {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const day = get('weekday')
  if (day === 'Sat' || day === 'Sun') return 'weekend'
  const mins = (Number(get('hour')) % 24) * 60 + Number(get('minute'))
  return mins >= 570 && mins < 960 ? 'open' : 'weekday-closed'
}

export function OrderTicket({
  code,
  open,
  onClose,
  side: initialSide,
  plan,
  heldQty: heldHint = 0,
  lastPrice: lastPriceHint,
  suggestedStop,
  onPlaced,
  footer,
  source,
  sourceRef,
  strategyId,
  timeframe,
  initialPrice,
  initialShares,
  initialType,
  track,
  floating = false,
  context,
}: {
  code: string
  open: boolean
  onClose: () => void
  side: 'BUY' | 'SELL'
  /** A signal's plan: entry / stop / target. Absent for a manual trade. */
  plan?: TicketPlan
  /** Paper shares held, if the caller knows; the ticket re-reads it on open. */
  heldQty?: number
  lastPrice?: number | null
  /** A stop to prefill when there's no plan (e.g. 1.5×ATR from the stock page). */
  suggestedStop?: number | null
  onPlaced?: (r: PaperOrderOut) => void
  /** Extra controls under the summary (e.g. "move signal to History"). */
  footer?: React.ReactNode
  /** Where this trade came from — written to the trade journal (T4). */
  source: OrderSource
  sourceRef?: string | null
  strategyId?: string | null
  timeframe?: string | null
  /** Prefills: a limit price (chart), a share count (reduce 50%), the type. */
  initialPrice?: number | null
  initialShares?: number | null
  initialType?: 'LIMIT' | 'MARKET'
  /** An untracked signal's setup: tracked on Signals as the order goes in,
   *  and the journal links the order to that row (its source_ref). */
  track?: TradeChanceIn | null
  /** A floating panel over a chart (no backdrop) whose levels are drawn on
   *  that chart and follow its dragged lines. */
  floating?: boolean
  /** Where the prefilled levels came from. */
  context?: string
}) {
  const canWrite = useCanWrite()
  const [risk, setRisk] = usePersistentState<number>('orders.risk', 500)
  const [amount, setAmount] = usePersistentState<number>('orders.amount', 5000)
  const [side, setSide] = useState(initialSide)
  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET'>('LIMIT')
  const [price, setPrice] = useState(0)
  const [stop, setStop] = useState<number | ''>('')
  const [targetIn, setTargetIn] = useState<number | ''>('')
  const [mode, setMode] = useState<SizeMode>('amount')
  const [shares, setShares] = useState(0)
  const [busy, setBusy] = useState(false)
  const [maxQty, setMaxQty] = useState<MaxTradeQty | null>(null)
  const [equity, setEquity] = useState<number | null>(null)
  const [cash, setCash] = useState<number | null>(null)
  const [working, setWorking] = useState(0)
  const [heldQty, setHeldQty] = useState(heldHint)
  const [note, setNote] = useState('')
  const [tags, setTags] = useState('')
  const [protect, setProtect] = useState(true)
  const [breakeven, setBreakeven] = useState(true)
  const [trail, setTrail] = useState<TrailDraft>(TRAIL_RECOMMENDED)
  const [holdDays, setHoldDays] = useState('')
  const [nextEarnings, setNextEarnings] = useState<string | null>(null)
  // The ticket reads its own quote, so a ticket opened from Signals / Insight
  // (no price passed in) still shows the last, close and extended-hours price.
  const [quote, setQuote] = useState<Quote | null>(null)
  const lastPrice = quote?.last_price ?? lastPriceHint ?? null
  // Quick Trade: saved presets, the daily ATR they place stops with
  // (undefined = still reading), and which preset is applied.
  const [presets, savePresets, presetsReady] = useQuickPresets()
  const [atrVal, setAtrVal] = useState<number | null | undefined>(undefined)
  const [applied, setApplied] = useState<string | null>(null)
  const autoDone = useRef(false)
  const [exitOpen, setExitOpen] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)

  // Reset to the prefill every time the ticket opens.
  useEffect(() => {
    if (!open) return
    const entry = initialPrice ?? plan?.entry ?? lastPriceHint ?? 0
    setQuote(null)
    // A suggested stop (1.5×ATR below) only fits a buy; a plan carries its own.
    const st = plan?.stop ?? (initialSide === 'BUY' ? suggestedStop ?? null : null)
    setSide(initialSide)
    setOrderType(initialType ?? 'LIMIT')
    setPrice(Math.round(entry * 100) / 100)
    setStop(st != null ? Math.round(st * 100) / 100 : '')
    setTargetIn(plan?.target != null ? Math.round(plan.target * 100) / 100 : '')
    // Selling what you hold: the held quantity. Otherwise risk-size when a
    // stop is known, else size by amount.
    if (initialShares != null && initialShares > 0) {
      setMode('shares')
      setShares(initialShares)
    } else if (initialSide === 'SELL' && heldHint > 0 && !plan) {
      setMode('shares')
      setShares(heldHint)
    } else {
      setMode(st != null ? 'risk' : 'amount')
    }
    setMaxQty(null)
    setWorking(0)
    setHeldQty(heldHint)
    // A ticket from a signal opens with the setup written into the journal note
    setNote(signalNote({ strategy_id: strategyId, timeframe, source }, plan))
    setTags('')
    setProtect(true)
    setBreakeven(true)
    setTrail(TRAIL_RECOMMENDED)
    setHoldDays('')
    setNextEarnings(null)
    setApplied(null)
    setAtrVal(undefined)
    autoDone.current = false
    // saved daily bars only (never a fetch: no history quota): ATR(14) for the Quick Trade stop
    getCandles(code, 60, undefined, false, true)
      .then((b) => setAtrVal(atr(b)))
      .catch(() => setAtrVal(null))
    getEarnings(code)
      .then((e) => setNextEarnings(e.next_date))
      .catch(() => {})
    let alive = true
    getPositions('paper')
      .then((ps) => {
        if (!alive) return
        const q = ps.find((p) => p.code === code)?.qty ?? 0
        setHeldQty(q)
        // Selling with no hint yet: default to closing what's held.
        if (initialSide === 'SELL' && !plan && heldHint === 0 && initialShares == null && q > 0) {
          setMode('shares')
          setShares(q)
        }
      })
      .catch(() => {})
    getAccountSummary('paper')
      .then((a) => {
        if (!alive) return
        setEquity(a.total_assets)
        setCash(a.cash)
      })
      .catch(() => {
        if (!alive) return
        setEquity(null)
        setCash(null)
      })
    getOpenOrders(code)
      .then((os) => alive && setWorking(os.length))
      .catch(() => {})
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Nothing to prefill the limit with until the quote lands: use its last price.
  useEffect(() => {
    if (open && price === 0 && quote?.last_price) setPrice(Math.round(quote.last_price * 100) / 100)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quote])

  // ---- Quick Trade
  // The freshest print to enter at: live in the session, else the pre-market /
  // after-hours print, else the last close.
  const freshPx = () => {
    if (!quote?.last_price) return lastPrice
    const regular = !code.startsWith('US.') || usSession() === 'open'
    return (regular ? null : pickExtendedHours(quote)?.price) ?? quote.last_price
  }
  const applyPreset = (p: QuickPreset, entryAt?: number | null, sideLong = side === 'BUY') => {
    setRisk(p.risk)
    setApplied(p.id)
    if (plan) {
      // a signal's levels stay: the preset only sets the dollar risk
      if (plan.stop != null) setMode('risk')
      return
    }
    const entry = entryAt ?? freshPx()
    if (!entry || entry <= 0) return
    const lv = presetLevels(p, entry, atrVal ?? null, sideLong)
    setOrderType('LIMIT')
    setPrice(Math.round(entry * 100) / 100)
    setStop(Math.round(lv.stop * 100) / 100)
    setTargetIn(lv.target != null ? Math.round(lv.target * 100) / 100 : '')
    setMode('risk')
  }
  // The default preset fills a fresh ticket once the price and ATR are in.
  // Not for closing a holding (a sell / a set share count).
  useEffect(() => {
    if (!open || autoDone.current || !presetsReady || atrVal === undefined) return
    if (!plan && !quote?.last_price && !lastPriceHint) return
    autoDone.current = true
    const def = presets.find((p) => p.auto)
    if (!def || initialShares != null || (initialSide === 'SELL' && !plan)) return
    applyPreset(def, initialPrice ?? undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetsReady, atrVal, quote, presets])
  // flipping Buy / Sell re-places an applied preset's levels on the other side
  useEffect(() => {
    if (!applied || plan) return
    const p = presets.find((x) => x.id === applied)
    if (p) applyPreset(p, price > 0 ? price : undefined, side === 'BUY')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side])
  const appliedP = presets.find((x) => x.id === applied) ?? null
  const quickNote = (() => {
    if (!appliedP) return null
    if (plan) return `Signal levels kept. ${appliedP.name} sets the risk: a stop-out loses $${appliedP.risk}.`
    if (!(price > 0) || !(typeof stop === 'number' && stop > 0)) return null
    const lv = presetLevels(appliedP, price, atrVal ?? null, side === 'BUY')
    return `Stop ${lv.how} ${side === 'BUY' ? 'below' : 'above'} ${fmtPx(price)}${
      appliedP.targetR ? `, target ${appliedP.targetR}R` : ''
    }. A stop-out loses $${appliedP.risk}.`
  })()

  // Buying power at the current price (debounced: it's a moomoo round-trip).
  const refPx = orderType === 'LIMIT' ? price : (lastPrice ?? price)
  useEffect(() => {
    if (!open || !(refPx > 0)) return
    let alive = true
    const t = setTimeout(() => {
      getMaxTradeQty(code, refPx, orderType)
        .then((m) => alive && setMaxQty(m))
        .catch(() => alive && setMaxQty(null))
    }, 400)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [open, code, refPx, orderType])

  const long = side === 'BUY'
  const stopNum = typeof stop === 'number' && stop > 0 ? stop : null
  const qty =
    mode === 'shares'
      ? shares
      : mode === 'risk' && stopNum != null
        ? sharesForRisk(risk, refPx, stopNum)
        : refPx > 0
          ? Math.floor(amount / refPx)
          : 0
  const value = qty * refPx
  const lossAtStop = stopNum != null ? qty * Math.abs(refPx - stopNum) : null
  const target = typeof targetIn === 'number' && targetIn > 0 ? targetIn : null
  // Reward : risk from THIS entry (a market order fills near the last price,
  // not at the signal's entry — buying late shrinks what's left to the target)
  const rr = stopNum != null && target != null && refPx > 0 && Math.abs(refPx - stopNum) > 0
    ? (long ? target - refPx : refPx - target) / Math.abs(refPx - stopNum)
    : null
  // the reward multiple the plan was built with, to re-base the target on
  const planR = plan && plan.stop != null && plan.target != null && Math.abs(plan.entry - plan.stop) > 0
    ? plan.targetR ?? Math.abs(plan.target - plan.entry) / Math.abs(plan.entry - plan.stop)
    : null
  const rebaseTarget = () => {
    if (stopNum == null || planR == null || refPx <= 0) return
    const t = long ? refPx + planR * (refPx - stopNum) : refPx - planR * (stopNum - refPx)
    setTargetIn(Math.round(t * 100) / 100)
  }
  const gainAtTarget = target != null ? qty * Math.abs(target - refPx) : null
  const maxForSide = long ? maxQty?.max_cash_and_margin_buy ?? maxQty?.max_cash_buy : maxQty?.max_position_sell
  const shortQty = !long ? Math.max(0, qty - heldQty) : 0

  // A floating ticket shows its levels on the ticker's charts, and takes a
  // dragged line's price back.
  const draftEntry = orderType === 'LIMIT' ? (price > 0 ? price : null) : (lastPrice ?? null)
  useEffect(() => {
    if (!floating || !open) return
    setTicketDraft({ code, long, entry: draftEntry, stop: stopNum, target })
  }, [floating, open, code, long, draftEntry, stopNum, target])
  useEffect(() => {
    if (!floating || !open) return
    const off = onTicketNudge((f, p) => {
      const v = Math.round(p * 100) / 100
      if (f === 'entry') {
        setOrderType('LIMIT')
        setPrice(v)
      } else if (f === 'stop') setStop(v)
      else setTargetIn(v)
    })
    return () => {
      off()
      setTicketDraft(null)
    }
  }, [floating, open])

  // ---- guards: warnings inform, blockers stop the Place button
  const warnings: string[] = []
  const blockers: string[] = []
  const session = code.startsWith('US.') ? usSession() : 'open'
  if (session === 'weekend')
    warnings.push(
      'US market is closed for the weekend. Paper orders are day-only — one placed now is cancelled at the end of today without filling.',
    )
  else if (session === 'weekday-closed')
    warnings.push('Outside US market hours (9:30–16:00 ET). Paper has no extended hours — the order waits for the regular session.')
  if (orderType === 'LIMIT' && lastPrice && price > 0 && Math.abs(price / lastPrice - 1) > 0.05)
    warnings.push(`Limit is ${((price / lastPrice - 1) * 100).toFixed(1)}% from the last price (${fmtPx(lastPrice)}) — check for a typo.`)
  if (equity && value > equity * 0.25)
    warnings.push(`This position is ${((value / equity) * 100).toFixed(0)}% of the paper account.`)
  const closingNow = !long && qty <= heldQty && heldQty > 0
  const earnWarn = !closingNow ? earningsWarning(nextEarnings, holdDays ? tradingDaysAhead(Number(holdDays)) : null) : null
  if (earnWarn) warnings.push(earnWarn)
  if (working > 0) warnings.push(`${working} order${working === 1 ? ' is' : 's are'} already working on ${displayCode(code)}.`)
  // Entry vs exit levels, for a limit (its price) AND a market order (the last
  // price): a target already behind the entry would be sold the moment the
  // exit is armed (SMCI, 2026-10-21), a stop past it is an instant loss.
  const opening = !(!long && qty <= heldQty && heldQty > 0)
  if (opening && orderType === 'MARKET' && !(lastPrice && lastPrice > 0) && (stopNum != null || target != null))
    blockers.push('No live price to check the stop and target against — use a Limit order.')
  if (opening && refPx > 0 && stopNum != null && (long ? refPx <= stopNum : refPx >= stopNum))
    blockers.push(
      orderType === 'LIMIT'
        ? 'The limit is past the stop — it would fill straight into a loss.'
        : `The market (${fmtPx(refPx)}) is already past the stop — it would sell straight into a loss.`,
    )
  if (opening && refPx > 0 && target != null && (long ? target <= refPx : target >= refPx))
    blockers.push(
      `The target ${fmtPx(target)} is already ${long ? 'below' : 'above'} your ${orderType === 'LIMIT' ? 'limit' : 'market price'} ${fmtPx(refPx)} — it would sell the moment it fills. Raise it, or Re-base Target.`,
    )
  else if (opening && rr != null && rr < 1)
    warnings.push(
      `From ${fmtPx(refPx)} the target is only ${rr.toFixed(2)}R away${planR ? ` (the signal planned ${planR.toFixed(1)}R from ${fmtPx(plan!.entry)})` : ''} — you'd risk more than you can win.`,
    )
  if (opening && plan && orderType === 'MARKET' && lastPrice && Math.abs(lastPrice / plan.entry - 1) > 0.01)
    warnings.push(
      `Market is ${((lastPrice / plan.entry - 1) * 100).toFixed(1)}% ${lastPrice > plan.entry ? 'above' : 'below'} the signal's entry (${fmtPx(plan.entry)}). A Limit at the entry waits for the planned price.`,
    )
  if (shortQty > 0) {
    if (!code.startsWith('US.')) blockers.push('Paper can only short US stocks.')
    else if (maxQty && (maxQty.max_sell_short ?? 0) < shortQty)
      blockers.push(`Selling ${shortQty} more than you hold would open a short — moomoo allows ${maxQty.max_sell_short ?? 0} here.`)
  }
  if (maxForSide != null && long && qty > maxForSide)
    blockers.push(`More than the account can buy (${Math.floor(maxForSide)} max).`)
  const valid = qty > 0 && (orderType === 'MARKET' || price > 0) && blockers.length === 0
  // Opening (or adding to) a position with a stop can be protected by the
  // backend's exit watch; closing what you hold has nothing to protect.
  const closing = !long && qty <= heldQty && heldQty > 0
  const canProtect = !closing
  const willProtect = canProtect && protect && (stopNum != null || target != null || trailUsable(trail, stopNum != null) || !!holdDays)

  const submit = async () => {
    setBusy(true)
    try {
      // A trade from a signal you weren't tracking yet: start tracking it first,
      // so the order's journal row points at the tracked setup and Signals follows
      // its fill and result. A refusal (already tracked / in History) never blocks
      // the order itself.
      let ref = sourceRef ?? null
      if (track && !ref) {
        try {
          const c = await addTradeChance(track)
          ref = String(c.id)
          pushToast(`Tracking ${displayCode(code)} on Signals`, { tone: 'info' })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          if (!/already/i.test(msg)) pushToast(`Couldn't track it on Signals: ${msg}`, { tone: 'error' })
        }
      }
      const r = await placePaperOrder({
        code,
        side,
        qty,
        order_type: orderType,
        price: orderType === 'LIMIT' ? Math.round(price * 100) / 100 : null,
        plan: {
          source,
          source_ref: ref,
          strategy_id: strategyId ?? null,
          timeframe: timeframe ?? null,
          entry: orderType === 'LIMIT' ? Math.round(price * 100) / 100 : (lastPrice ?? plan?.entry ?? null),
          stop: stopNum,
          target,
          risk_usd: lossAtStop != null ? Math.round(lossAtStop * 100) / 100 : null,
          note: note.trim() || null,
          tags: tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      })
      pushToast(
        `${r.trd_env === 'SIMULATE' ? 'Paper' : r.trd_env} order placed · ${long ? 'Buy' : 'Sell'} ${qty} ${displayCode(code)}${
          orderType === 'LIMIT' ? ` @ ${fmtPx(price)}` : ' at market'
        } · #${r.order_id}`,
        { tone: 'success' },
      )
      onPlaced?.(r)
      window.dispatchEvent(new Event(ORDERS_CHANGED))
      if (willProtect) {
        try {
          await createManagedExit({
            code,
            long,
            entry: refPx,
            stop: stopNum,
            target,
            breakeven_at_r: breakeven && stopNum != null ? 1 : null,
            ...trailBody(trail, stopNum != null),
            time_exit_date: holdDays ? tradingDaysAhead(Number(holdDays)) : null,
            source_order_id: r.order_id,
          })
          window.dispatchEvent(new Event(EXITS_CHANGED))
        } catch (e) {
          pushToast(`Order placed, but the managed exit wasn't set: ${e instanceof Error ? e.message : String(e)}`, {
            tone: 'error',
          })
        }
      }
      onClose()
    } catch (e) {
      pushToast(`Order failed: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const field =
    '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none w-full min-w-0 rounded-lg border border-edge bg-page py-1.5 pl-5 pr-2 text-[12.5px] tabular-nums text-ink disabled:opacity-50'
  const seg = (on: boolean) =>
    // Selected = brand tint + ring: a bg-surface pill vanished on the ticket's
    // own surface, so the active choice wasn't obvious.
    `cursor-pointer rounded-md py-1.5 transition-colors ${on ? 'bg-brand/15 text-brand ring-1 ring-inset ring-brand/45 shadow-sm' : 'text-ink-muted hover:bg-surface/60 hover:text-ink'}`
  const card = 'rounded-xl border border-hairline bg-page/30 p-2.5'
  const money2 = (v: number) => `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const dollar = (child: React.ReactNode, prefix = '$', suffix?: React.ReactNode) => (
    <div>
      <div className="relative">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11.5px] text-ink-muted">{prefix}</span>
        {child}
        {suffix && (
          <span className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 text-[9.5px] tabular-nums @[26rem]/lv:block">
            {suffix}
          </span>
        )}
      </div>
      {/* a narrow card has no room inside the box: the amount sits under it */}
      {suffix && <span className="mt-0.5 block text-right text-[9.5px] tabular-nums @[26rem]/lv:hidden">{suffix}</span>}
    </div>
  )
  // the $ a stop-out loses / the target makes, shown inside those boxes
  const lossTag = lossAtStop != null ? <span className="text-down" title="What a stop-out loses (1R)">↘ −{money2(lossAtStop)}</span> : null
  const gainTag = gainAtTarget != null ? <span className="text-up" title="What the target makes">↗ +{money2(gainAtTarget)}</span> : null
  const lvlLabel = 'mb-1 flex min-w-0 items-center justify-between gap-1 text-[11px] font-semibold'
  const exitSummary = !canProtect
    ? 'Closing a holding: nothing to protect'
    : !protect
      ? 'Off: only the entry is sent'
      : [
          stopNum != null ? 'Stop' : null,
          target != null ? 'Target' : null,
          breakeven && stopNum != null ? 'Breakeven at +1R' : null,
          trailUsable(trail, stopNum != null) ? 'Trailing' : null,
          holdDays ? `${holdDays}-day exit` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'On: add a stop, trail or time exit'
  const priceBar = (
    <PriceBar code={code} onQuote={setQuote} />
  )
  const body = (
      <div className="space-y-2 text-[12.5px]">
        {floating && priceBar}
        <QuickTradeBar
          presets={presets}
          onSave={savePresets}
          applied={applied}
          onApply={(p) => applyPreset(p)}
          note={quickNote}
          current={
            stopNum != null && price > 0
              ? {
                  risk: Math.max(1, Math.round(mode === 'risk' ? risk : (lossAtStop ?? risk))),
                  stopMode: 'pct',
                  stopValue: Math.round((Math.abs(price - stopNum) / price) * 1000) / 10,
                  targetR: rr != null && rr > 0 ? Math.round(rr * 10) / 10 : null,
                }
              : null
          }
        />
        {floating && (
          <p className="-mt-0.5 rounded-lg border border-hairline bg-page/40 px-2.5 py-1.5 text-[11px] leading-snug text-ink-muted">
            The entry, stop and target are drawn on the chart. Drag a line there to change it here.
          </p>
        )}

        {/* side + order type, one row */}
        <div className={`grid gap-2 ${plan ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {!plan && (
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-page/40 p-1 text-xs font-bold uppercase tracking-wide">
              <button type="button" onClick={() => setSide('BUY')} className={long ? 'cursor-pointer rounded-md bg-up py-1.5 text-black shadow-sm' : seg(false)}>
                Buy
              </button>
              <button
                type="button"
                onClick={() => setSide('SELL')}
                title={heldQty > 0 ? `You hold ${heldQty}` : undefined}
                className={!long ? 'cursor-pointer rounded-md bg-down py-1.5 text-black shadow-sm' : seg(false)}
              >
                Sell{heldQty > 0 ? <span className="ml-1 font-semibold normal-case opacity-80">· {heldQty}</span> : ''}
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-page/40 p-1 text-xs font-semibold">
            <button type="button" onClick={() => setOrderType('LIMIT')} className={seg(orderType === 'LIMIT')}>
              {plan ? 'Limit at Entry' : 'Limit'}
            </button>
            <button type="button" onClick={() => setOrderType('MARKET')} className={seg(orderType === 'MARKET')}>
              Market
            </button>
          </div>
        </div>

        {/* levels: entry / stop / target, and what each is worth */}
        <div className={`${card} @container/lv`}>
          <div className="grid grid-cols-3 items-start gap-2">
            <label className="block min-w-0">
              <span className={`${lvlLabel} text-ink-2`}>
                <span className="truncate">Limit Price</span>
              </span>
              {dollar(
                <input
                  type="number"
                  step="0.01"
                  disabled={orderType === 'MARKET'}
                  value={orderType === 'MARKET' ? '' : price}
                  placeholder="market"
                  onChange={(e) => setPrice(Number(e.target.value))}
                  className={field}
                />,
              )}
            </label>
            <label className="block min-w-0">
              <span className={lvlLabel} title="Stop (optional)">
                <span className="truncate text-down">Stop</span>
                {lossTag && <span className="text-[10px] font-semibold text-ink-muted" title="A stop-out loses 1R">1R</span>}
              </span>
              {dollar(
                <input
                  type="number"
                  step="0.01"
                  value={stop}
                  placeholder="optional"
                  onChange={(e) => {
                    const v = e.target.value === '' ? '' : Number(e.target.value)
                    setStop(v)
                    if (v === '' && mode === 'risk') setMode('amount')
                  }}
                  className={`${field} ${lossTag ? '@[26rem]/lv:!pr-16' : ''}`}
                />,
                '$',
                lossTag,
              )}
            </label>
            <label className="block min-w-0">
              <span className={lvlLabel} title="Target (optional)">
                <span className="truncate text-up">Target</span>
                {rr != null && (
                  <span
                    className={`shrink-0 rounded border px-1 text-[10px] font-semibold tabular-nums ${
                      rr >= 1.5 ? 'border-up/40 bg-up/10 text-up' : rr >= 1 ? 'border-edge text-ink-2' : 'border-warn/40 bg-warn/10 text-warn'
                    }`}
                    title="Reward : risk from this entry"
                  >
                    R:R {rr.toFixed(1)}
                  </span>
                )}
              </span>
              {dollar(
                <input
                  type="number"
                  step="0.01"
                  value={targetIn}
                  placeholder="optional"
                  onChange={(e) => setTargetIn(e.target.value === '' ? '' : Number(e.target.value))}
                  className={`${field} ${gainTag ? '@[26rem]/lv:!pr-16' : ''}`}
                />,
                '$',
                gainTag,
              )}
            </label>
          </div>
          {planR != null && stopNum != null && target != null && rr != null && Math.abs(rr - planR) > 0.15 && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
              <span>
                Signal plan: {fmtPx(plan!.entry)} entry, {planR.toFixed(1)}R target. From {fmtPx(refPx)} it&apos;s {rr.toFixed(2)}R.
              </span>
              <button
                type="button"
                onClick={rebaseTarget}
                title={`Keep the stop, put the target ${planR.toFixed(1)}R from ${fmtPx(refPx)}`}
                className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 font-semibold text-brand hover:bg-brand/20"
              >
                Re-base Target ({planR.toFixed(1)}R)
              </button>
            </div>
          )}
        </div>

        {/* sizing */}
        <div className={card}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-ink">Size By</span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-hairline bg-page/40 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                disabled={stopNum == null}
                title={stopNum == null ? 'Set a stop to size by risk' : undefined}
                onClick={() => setMode('risk')}
                className={`${seg(mode === 'risk')} px-2 !py-1 disabled:cursor-not-allowed disabled:opacity-40`}
              >
                Risk $
              </button>
              <button type="button" onClick={() => setMode('amount')} className={`${seg(mode === 'amount')} px-2 !py-1`}>
                Amount $
              </button>
              <button
                type="button"
                onClick={() => {
                  setShares(qty)
                  setMode('shares')
                }}
                className={`${seg(mode === 'shares')} px-2 !py-1`}
              >
                Shares
              </button>
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
            {mode === 'risk'
              ? dollar(
                  <input type="number" step="50" min="0" value={risk} onChange={(e) => setRisk(Math.max(0, Number(e.target.value)))} className={`${field} !py-2 text-[14px] font-semibold`} />,
                )
              : mode === 'amount'
                ? dollar(
                    <input type="number" step="500" min="0" value={amount} onChange={(e) => setAmount(Math.max(0, Number(e.target.value)))} className={`${field} !py-2 text-[14px] font-semibold`} />,
                  )
                : dollar(
                    <input
                      type="number"
                      step="1"
                      min="0"
                      value={shares}
                      onChange={(e) => setShares(Math.max(0, Math.floor(Number(e.target.value))))}
                      className={`${field} !py-2 !pl-7 text-[14px] font-semibold`}
                    />,
                    'Qty',
                  )}
            <div className="rounded-lg border border-hairline bg-page/40 px-2.5 py-1 text-right tabular-nums">
              <span className="block text-[13px] font-bold text-ink">
                {qty} <span className="text-[11px] font-normal text-ink-muted">{qty === 1 ? 'share' : 'shares'}</span>
              </span>
              <span className="block text-[10.5px] text-ink-muted" data-money>
                {money2(value)} total
              </span>
            </div>
          </div>
          {maxForSide != null && maxForSide > 0 && (
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
              <span>
                {long ? 'Max Buy' : 'Can Sell'} {Math.floor(maxForSide).toLocaleString()}
              </span>
              <div className="flex gap-1.5">
                {[0.25, 0.5, 1].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setShares(Math.floor(maxForSide * f))
                      setMode('shares')
                    }}
                    className="cursor-pointer rounded-md border border-edge px-2 py-0.5 font-semibold text-ink-2 hover:border-ink-muted hover:text-ink"
                  >
                    {f * 100}%
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {long && (cash != null || maxQty?.max_cash_and_margin_buy != null) && (
          <FundsStrip
            cash={cash}
            power={maxQty?.max_cash_and_margin_buy != null && refPx > 0 ? maxQty.max_cash_and_margin_buy * refPx : null}
            cost={value}
          />
        )}

        {blockers.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-down/40 bg-down/[0.06] px-3 py-1.5 text-[11.5px] text-down">
            {blockers.map((b) => (
              <li key={b} className="flex gap-2">
                <span aria-hidden>✕</span>
                <span>{b}</span>
              </li>
            ))}
          </ul>
        )}
        {warnings.length > 0 && (
          <ul className="space-y-1.5 rounded-xl border border-warn/40 bg-warn/[0.06] px-3 py-1.5 text-[11.5px] leading-snug text-warn">
            {warnings.map((w) => (
              <li key={w} className="flex gap-2">
                <span aria-hidden>⚠</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        {/* the managed exit + journal, folded to one line each */}
        <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline">
          <Fold
            open={exitOpen}
            onToggle={() => setExitOpen((v) => !v)}
            icon="🛡"
            title="App-Managed Exit"
            on={canProtect && protect && willProtect}
            summary={exitSummary}
          >
            {canProtect ? (
              <div className="space-y-1.5 text-[11.5px] text-ink-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={protect} onChange={(e) => setProtect(e.target.checked)} className="accent-[#3987e5]" />
                  Protect with an app-managed exit
                </label>
                {protect && (
                  <div className="ml-5 space-y-1.5">
                    {stopNum != null && (
                      <label className="flex items-center gap-2 text-[11.5px] text-ink-muted">
                        <input type="checkbox" checked={breakeven} onChange={(e) => setBreakeven(e.target.checked)} className="accent-[#3987e5]" />
                        Move the stop to breakeven at +1R
                      </label>
                    )}
                    <TrailFields value={trail} onChange={setTrail} hasStop={stopNum != null} />
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-muted">
                      <span>Close after</span>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        value={holdDays}
                        placeholder="off"
                        onChange={(e) => setHoldDays(e.target.value)}
                        className="w-14 rounded border border-edge bg-page px-1.5 py-0.5 text-xs tabular-nums text-ink"
                      />
                      <span>trading days</span>
                    </div>
                    {!willProtect && <p className="text-[10.5px] text-warn">Add a stop, trail or time exit to protect it.</p>}
                  </div>
                )}
                <p className="text-[10.5px] text-ink-muted">
                  Paper has no stop orders, so the backend watches the price each minute in US hours and exits at market, only
                  while the PC is on. Set 🔔 alerts at the same levels as a backup.
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-ink-muted">
                Only the entry is sent: paper has no stop orders. Add a stop to protect it, or set 🔔 alerts.
              </p>
            )}
          </Fold>
          <Fold
            open={noteOpen}
            onToggle={() => setNoteOpen((v) => !v)}
            icon="📝"
            title="Journal Note & Tags"
            on={!!note.trim() || !!tags.trim()}
            summary={note.trim() || 'Why this trade?'}
          >
            <div className="space-y-2">
              <textarea
                value={note}
                maxLength={300}
                rows={2}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Why this trade? (journal note)"
                className="w-full resize-none rounded-lg border border-edge bg-page px-2 py-1.5 text-[11.5px] text-ink placeholder:text-ink-muted"
              />
              <input
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="tags, comma separated"
                className="w-full rounded-lg border border-edge bg-page px-2 py-1.5 text-[11.5px] text-ink placeholder:text-ink-muted"
              />
            </div>
          </Fold>
        </div>
        {footer}
      </div>
  )
  const actions = (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-lg border border-edge px-3.5 py-2 text-[12px] font-semibold text-ink-2 hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={busy || !valid || !canWrite}
          title={canWrite ? undefined : CANNOT_WRITE_HINT}
          className={`flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-bold text-black shadow-sm transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 ${
            long ? 'bg-up' : 'bg-down'
          }`}
        >
          {busy ? (
            'Placing…'
          ) : (
            <>
              <span className="truncate">Place Paper {long ? 'Buy' : 'Sell'}</span>
              <span className="truncate text-[11.5px] font-semibold opacity-75 tabular-nums" data-money>
                · {qty} {qty === 1 ? 'Share' : 'Shares'} ({money2(value)})
              </span>
            </>
          )}
        </button>
      </div>
  )
  const title = `${long ? 'Buy' : 'Sell'} ${displayCode(code)} · Paper`
  if (floating) {
    if (!open) return null
    return (
      <FloatingPanel
        title={title}
        subtitle={context ? `Levels from ${context}` : 'SIMULATE account only'}
        onClose={onClose}
        footer={actions}
        storageKey="orders.floatingAt"
        accent={long ? 'var(--color-up)' : 'var(--color-down)'}
      >
        {body}
      </FloatingPanel>
    )
  }
  const tone = long ? 'var(--color-up)' : 'var(--color-down)'
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-lg"
      compact
      title={
        <div className="flex items-center gap-2">
          <span
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[10.5px] font-black tracking-tight"
            style={{ color: tone, backgroundColor: `color-mix(in srgb, ${tone} 16%, transparent)`, border: `1px solid color-mix(in srgb, ${tone} 35%, transparent)` }}
          >
            {displayCode(code).slice(0, 5)}
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate text-[15px] font-bold text-ink">
                {long ? 'Buy' : 'Sell'} {displayCode(code)}
              </span>
              <span className="rounded-md border border-brand/50 bg-brand/10 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-brand">Paper</span>
            </span>
            <span className="block truncate text-[11px] font-normal text-ink-muted">
              {quote?.name ? `${quote.name} · ` : ''}Simulated Account
            </span>
          </span>
        </div>
      }
      subheader={priceBar}
      footer={actions}
    >
      {body}
    </Modal>
  )
}

const usd0 = (v: number) => `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`

/** What the account can spend, beside what this order costs: Cash (as moomoo
 *  reports it), Buying Power (max shares incl. margin x price) and the cash
 *  left after this order. Below zero means the order leans on margin. */
function FundsStrip({ cash, power, cost }: { cash: number | null; power: number | null; cost: number }) {
  const after = cash != null ? cash - cost : null
  const overPower = power != null && cost > power
  const onMargin = !overPower && after != null && after < 0
  const cell = 'min-w-0 rounded-lg border border-hairline bg-page/30 px-2.5 py-1.5'
  const k = 'block truncate text-[10px] uppercase tracking-wider text-ink-muted'
  return (
    <div>
      <div className="grid grid-cols-3 gap-2 tabular-nums" data-money>
        <div className={cell} title="Cash: the paper account's cash right now">
          <span className={k}>Cash</span>
          <span className="text-[12px] font-semibold text-ink">{cash != null ? usd0(cash) : '—'}</span>
        </div>
        <div className={cell} title="Buying Power: the most an order could spend at this price, cash plus margin (moomoo's max buy x price)">
          <span className={k}>Buying Power</span>
          <span className="text-[12px] font-semibold text-ink">{power != null ? usd0(power) : '—'}</span>
        </div>
        <div className={cell} title="Cash After: cash minus this order's cost. Below zero = the rest is borrowed on margin">
          <span className={k}>Cash After</span>
          <span className={`text-[12px] font-semibold ${after == null ? 'text-ink' : after < 0 ? 'text-warn' : 'text-up'}`}>
            {after != null ? usd0(after) : '—'}
          </span>
        </div>
      </div>
      {overPower ? (
        <p className="mt-1 text-[10.5px] text-down">This order costs {usd0(cost)}, more than the {usd0(power!)} buying power.</p>
      ) : onMargin ? (
        <p className="mt-1 text-[10.5px] text-warn">{usd0(-after!)} of this order would be on margin (more than your cash).</p>
      ) : null}
    </div>
  )
}
