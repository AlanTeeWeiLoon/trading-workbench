import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cancelPaperOrder, getManagedExits, getOpenOrders, getOrderPlans, getOrders, getQuotes, modifyPaperOrder } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useDismiss } from '../../hooks/useDismiss'
import { useScrollLock } from '../../hooks/useScrollLock'
import { useSheetGestures } from '../../hooks/useSheetGestures'
import { displayCode, money } from '../../lib/format'
import { usePageVisible } from '../../lib/pageVisible'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import { FloatPill, FloatSlot } from '../layout/FloatStack'
import { planLabel } from '../../lib/trackable'
import { useIsCompact } from '../../lib/viewport'
import type { ManagedExit, OrderPlan, OrderRow, Quote } from '../../types'
import { pickExtendedHours } from '../ui/ExtendedHours'
import { usSession } from './OrderTicket'
import { useConfirm } from '../ui/ConfirmDialog'
import { ORDERS_CHANGED } from './OrderWatcher'
import { GoLink } from '../ui/GoLink'

/* The Orders dock: a floating button in the bottom-right corner of every page
 * and the quick-view panel it opens — every paper order that can still fill,
 * plus today's and the last week's finished ones, as cards. It answers "did my
 * order go in? is it still waiting? did it fill or get cancelled?" without
 * leaving the page, and edits / cancels a working order in place.
 *
 * Data: GET /orders/open?working=false (today's orders, live from moomoo; the
 * app-wide OrderWatcher polls the same read, 2 s cached server-side), the
 * 10-min order cache for the 20 latest earlier ones, the trade journal (each order's plan)
 * and the managed exits (🛡 protected). Paper only: the app never places a
 * real order. */

const WORKING = new Set(['WAITING_SUBMIT', 'SUBMITTING', 'SUBMITTED', 'FILLED_PART'])

type Tone = 'work' | 'part' | 'done' | 'off' | 'bad'
const STATUS: Record<string, { label: string; tone: Tone; tip: string }> = {
  WAITING_SUBMIT: { label: 'Queued', tone: 'work', tip: 'Waiting to be sent to the market' },
  SUBMITTING: { label: 'Sending', tone: 'work', tip: 'On its way to the market' },
  SUBMITTED: { label: 'Working', tone: 'work', tip: 'Live at the market, waiting for a fill' },
  FILLED_PART: { label: 'Part Filled', tone: 'part', tip: 'Some shares filled; the rest is still working' },
  FILLED_ALL: { label: 'Filled', tone: 'done', tip: 'Every share filled' },
  CANCELLED_ALL: { label: 'Cancelled', tone: 'off', tip: 'Cancelled (by you, or a DAY order expiring at the close)' },
  CANCELLED_PART: { label: 'Part Cancelled', tone: 'off', tip: 'Some shares filled, the rest was cancelled' },
  FAILED: { label: 'Rejected', tone: 'bad', tip: 'The market refused it' },
  SUBMIT_FAILED: { label: 'Rejected', tone: 'bad', tip: 'It could not be sent' },
  TIMEOUT: { label: 'Timed Out', tone: 'bad', tip: 'No answer in time' },
  DELETED: { label: 'Deleted', tone: 'off', tip: 'Removed' },
}
const TONE: Record<Tone, string> = {
  work: 'border-warn/50 bg-warn/10 text-warn',
  part: 'border-brand/50 bg-brand/10 text-brand',
  done: 'border-up/50 bg-up/10 text-up',
  off: 'border-edge bg-page text-ink-muted',
  bad: 'border-down/50 bg-down/10 text-down',
}
const status = (o: OrderRow) => STATUS[o.order_status ?? ''] ?? { label: (o.order_status ?? '—').replace(/_/g, ' '), tone: 'off' as Tone, tip: '' }

/** moomoo stamps US orders in New York time ('2026-10-21 10:59:59'). */
function when(s: string | null): string {
  if (!s) return '—'
  const nyToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const d = s.slice(0, 10)
  const t = s.slice(11, 16)
  if (d === nyToday) return `Today ${t} ET`
  return `${new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${t} ET`
}

/** Regular US hours right now (holidays aren't known). */
function marketState(): { open: boolean; text: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  )
  const mins = Number(p.hour) * 60 + Number(p.minute)
  const weekend = p.weekday === 'Sat' || p.weekday === 'Sun'
  if (!weekend && mins >= 570 && mins < 960) return { open: true, text: 'US market open · closes 4:00 PM ET' }
  return { open: false, text: weekend || mins >= 960 ? 'US market closed · opens 9:30 AM ET' : 'Pre-market · paper fills from 9:30 AM ET' }
}

type Tab = 'working' | 'today' | 'recent'

export function OrdersDock() {
  const [open, setOpen] = useState(false)
  const [today, setToday] = useState<OrderRow[] | null>(null)
  const [recent, setRecent] = useState<OrderRow[] | null>(null)
  const [plans, setPlans] = useState<Map<string, OrderPlan>>(new Map())
  const [exits, setExits] = useState<ManagedExit[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('working')
  const [flash, setFlash] = useState(false)
  // Today / Recent: only orders that actually traded (fully or partly)
  const [fillsOnly, setFillsOnly] = useState(false)
  // last price per working ticker: how far each limit is from the market
  const [lasts, setLasts] = useState<Map<string, Quote>>(new Map())
  const visible = usePageVisible()
  const compact = useIsCompact()

  // Today's orders (live) — the badge's source, so it's read even while closed.
  const loadToday = useCallback(async () => {
    try {
      setToday(await getOpenOrders(undefined, false))
      setErr(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }, [])
  // The rest (history, journal, exits) only when the panel is open.
  const loadMore = useCallback(async () => {
    const [h, p, x] = await Promise.allSettled([getOrders('paper'), getOrderPlans(), getManagedExits()])
    if (h.status === 'fulfilled') setRecent(h.value)
    if (p.status === 'fulfilled') setPlans(new Map(p.value.map((r) => [r.order_id, r])))
    if (x.status === 'fulfilled') setExits(x.value)
  }, [])

  const working = useMemo(() => (today ?? []).filter((o) => WORKING.has(o.order_status ?? '')), [today])
  const nWorking = working.length

  // Poll: 15 s while open or anything is working, 60 s otherwise; any order
  // change anywhere (fill toast, a ticket) refreshes at once and flashes the button.
  useEffect(() => {
    if (!visible) return
    void loadToday()
    const t = window.setInterval(() => void loadToday(), open || nWorking > 0 ? 15_000 : 60_000)
    return () => window.clearInterval(t)
  }, [visible, open, nWorking, loadToday])
  useEffect(() => {
    if (open) void loadMore()
  }, [open, loadMore])
  useEffect(() => {
    let t = 0
    const bump = () => {
      void loadToday()
      if (open) void loadMore()
      setFlash(true)
      window.clearTimeout(t)
      t = window.setTimeout(() => setFlash(false), 1600)
    }
    window.addEventListener(ORDERS_CHANGED, bump)
    return () => {
      window.removeEventListener(ORDERS_CHANGED, bump)
      window.clearTimeout(t)
    }
  }, [open, loadToday, loadMore])

  // Today's finished orders, and the 20 latest before today (the cache),
  // newest first; a today order is never repeated in Recent.
  const doneToday = useMemo(() => (today ?? []).filter((o) => !WORKING.has(o.order_status ?? '')), [today])
  const older = useMemo(() => {
    const ids = new Set((today ?? []).map((o) => o.order_id))
    return (recent ?? [])
      .filter((o) => !ids.has(o.order_id))
      .sort((a, b) => (b.updated_time ?? b.create_time ?? '').localeCompare(a.updated_time ?? a.create_time ?? ''))
      .slice(0, 20)
  }, [recent, today])
  const listed = tab === 'working' ? working : tab === 'today' ? doneToday : older
  const rows = tab !== 'working' && fillsOnly ? listed.filter((o) => (o.dealt_qty ?? 0) > 0) : listed
  // quotes for the working tickers while the panel is open (refreshed with the list)
  const workingCodes = useMemo(() => [...new Set(working.map((o) => o.code))].sort().join(','), [working])
  useEffect(() => {
    if (!open || !workingCodes) return
    let dead = false
    getQuotes(workingCodes.split(','))
      .then((qs) => !dead && setLasts(new Map(qs.filter((q) => q.last_price != null).map((q) => [q.code, q]))))
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [open, workingCodes, today])
  const protectedCodes = useMemo(() => new Set(exits.filter((x) => x.status === 'active').map((x) => x.code)), [exits])
  const watched = exits.filter((x) => x.status === 'active').length

  // Opening lands on the tab that has something to show.
  const openPanel = () => {
    setTab(nWorking > 0 ? 'working' : doneToday.length > 0 ? 'today' : 'recent')
    setOpen(true)
  }

  return (
    <>
      <DockButton count={nWorking} flash={flash} open={open} onClick={() => (open ? setOpen(false) : openPanel())} />
      {open && (
        <DockPanel
          compact={compact}
          onClose={() => setOpen(false)}
          tab={tab}
          setTab={setTab}
          counts={{ working: nWorking, today: doneToday.length, recent: older.length }}
          rows={rows}
          working={working}
          fillsOnly={fillsOnly}
          setFillsOnly={setFillsOnly}
          lasts={lasts}
          loading={today === null || (tab === 'recent' && recent === null)}
          err={err}
          plans={plans}
          protectedCodes={protectedCodes}
          watched={watched}
          onChanged={() => {
            void loadToday()
            window.dispatchEvent(new Event(ORDERS_CHANGED))
          }}
        />
      )}
    </>
  )
}

/* ---- the floating button: the bottom slot of the floating column ---------- */
function DockButton({ count, flash, open, onClick }: { count: number; flash: boolean; open: boolean; onClick: () => void }) {
  return (
    <FloatSlot name="orders">
      <FloatPill
        onClick={onClick}
        expanded={open}
        dataAttr={{ 'data-orders-fab': true }}
        ariaLabel={count ? `Orders: ${count} working` : 'Orders'}
        label={count ? `${count} Working` : 'Orders'}
        tone={`${open ? 'border-brand/60' : count ? 'border-warn/50' : 'border-hairline'} ${flash ? 'ring-2 ring-brand/60' : ''}`}
        icon={
          <span className="relative">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden className={count ? 'text-warn' : ''}>
              <path d="M5 2.5h10a1 1 0 0 1 1 1v14l-2.5-1.5L11 17.5 8.5 16 6 17.5 4 16V3.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <path d="M7 7h6M7 10h6M7 13h3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            {count > 0 && (
              <span className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center">
                <span className="home-ping absolute inline-flex h-full w-full rounded-full bg-warn/60" />
                <span className="relative inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 text-[10px] font-bold leading-none tabular-nums text-black">
                  {count}
                </span>
              </span>
            )}
          </span>
        }
      />
    </FloatSlot>
  )
}

/* ---- the panel ------------------------------------------------------------- */

function DockPanel({
  compact,
  onClose,
  tab,
  setTab,
  counts,
  rows,
  working,
  fillsOnly,
  setFillsOnly,
  lasts,
  loading,
  err,
  plans,
  protectedCodes,
  watched,
  onChanged,
}: {
  compact: boolean
  onClose: () => void
  tab: Tab
  setTab: (t: Tab) => void
  counts: Record<Tab, number>
  rows: OrderRow[]
  working: OrderRow[]
  fillsOnly: boolean
  setFillsOnly: (v: boolean) => void
  lasts: Map<string, Quote>
  loading: boolean
  err: string | null
  plans: Map<string, OrderPlan>
  protectedCodes: Set<string>
  watched: number
  onChanged: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const canWrite = useCanWrite()
  const confirm = useConfirm()
  const [cancelling, setCancelling] = useState(false)
  // Cancel every working order — moomoo paper has no cancel-all, so one by
  // one, after a confirmation that lists them.
  const cancelAll = async () => {
    const list = working
    if (!list.length) return
    const ok = await confirm({
      title: `Cancel all ${list.length} working order${list.length === 1 ? '' : 's'}?`,
      message: list
        .map((o) => `${o.trd_side.startsWith('BUY') ? 'Buy' : 'Sell'} ${o.qty} ${displayCode(o.code)}${o.order_type === 'MARKET' ? ' at market' : o.price ? ` @ ${money(o.price)}` : ''}`)
        .join(' · '),
      confirmLabel: 'Cancel All',
      cancelLabel: 'Keep Them',
      tone: 'danger',
    })
    if (!ok) return
    setCancelling(true)
    let done = 0
    const failed: string[] = []
    for (const o of list) {
      try {
        await cancelPaperOrder(o.order_id)
        done += 1
      } catch {
        failed.push(displayCode(o.code))
      }
    }
    setCancelling(false)
    pushToast(
      failed.length ? `Cancelled ${done} of ${list.length} · couldn't cancel ${failed.join(', ')}` : `Cancelled ${done} order${done === 1 ? '' : 's'}`,
      { tone: failed.length ? 'error' : 'success' },
    )
    onChanged()
  }
  // outside press / page scroll / Esc closes it; pressing the button toggles.
  // As a phone bottom sheet the page behind is frozen instead, and a scroll
  // never closes it: a drag that starts on the sheet's header (or a list
  // already at its end) would otherwise scroll the page and shut the sheet.
  useScrollLock(compact)
  // As a sheet the backdrop closes it on its own click (below), so the tap is
  // used up by the backdrop: closing on the press let the tap's click land on
  // the page underneath. Drag down to close like Lens (useSheetGestures).
  const overlay = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useDismiss(box, onClose, {
    also: () => (compact ? overlay.current : document.querySelector<HTMLElement>('[data-orders-fab]')),
    scroll: !compact,
  })
  useSheetGestures(compact, overlay, box, list, onClose)
  const mkt = marketState()
  const tabs: [Tab, string][] = [
    ['working', 'Working'],
    ['today', 'Today'],
    ['recent', 'Recent'],
  ]
  const body = (
    <div
      ref={box}
      role="dialog"
      aria-label="Orders quick view"
      className={
        compact
          ? 'ui-sheet fixed inset-x-0 bottom-0 z-[55] flex max-h-[80dvh] flex-col overscroll-contain rounded-t-2xl border border-hairline bg-page pb-[env(safe-area-inset-bottom)] shadow-2xl'
          : 'ui-dock fixed bottom-20 right-6 z-[55] flex max-h-[min(40rem,78vh)] w-[25rem] flex-col rounded-2xl border border-hairline bg-page shadow-2xl'
      }
    >
      {compact && <div data-sheet-handle className="py-1"><div aria-hidden className="mx-auto mt-1 h-1 w-10 rounded-full bg-edge" /></div>}
      <div data-sheet-handle className="flex items-center gap-2 px-4 pb-2 pt-2">
        <h3 className="text-[14px] font-bold text-ink">Orders</h3>
        <span className="rounded-full border border-edge px-1.5 py-px text-[10.5px] font-semibold text-ink-muted">Paper</span>
        <span className={`ml-auto flex items-center gap-1.5 text-[11px] ${mkt.open ? 'text-up' : 'text-ink-muted'}`} title="Regular US hours (holidays not known)">
          <span className={`h-1.5 w-1.5 rounded-full ${mkt.open ? 'bg-up' : 'bg-ink-muted'}`} />
          {mkt.text}
        </span>
        <button type="button" onClick={onClose} aria-label="Close" className="cursor-pointer rounded-md px-1.5 text-ink-muted hover:text-ink">
          ✕
        </button>
      </div>
      <div role="tablist" className="mx-4 mb-2 grid grid-cols-3 rounded-lg border border-hairline p-0.5 text-[12px] font-semibold">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`cursor-pointer rounded-md px-2 py-1 transition ${tab === k ? 'bg-brand/15 text-brand ring-1 ring-inset ring-brand/45 shadow-sm' : 'text-ink-muted hover:text-ink-2'}`}
          >
            {label}
            <span className={`ml-1 tabular-nums ${k === 'working' && counts.working ? 'text-warn' : 'text-ink-muted'}`}>{counts[k]}</span>
          </button>
        ))}
      </div>
      <div className="mx-4 mb-2 flex min-h-6 items-center gap-2 text-[11.5px]">
        {tab === 'working' ? (
          <>
            <span className="text-ink-muted">{working.length ? 'Live at the market, waiting to fill' : ''}</span>
            {working.length > 1 && (
              <button
                type="button"
                onClick={() => void cancelAll()}
                disabled={!canWrite || cancelling}
                title={canWrite ? 'Cancel every working order (asks first)' : CANNOT_WRITE_HINT}
                className="ml-auto cursor-pointer rounded-md border border-down/40 px-2 py-0.5 font-semibold text-down hover:bg-down/10 disabled:opacity-40"
              >
                {cancelling ? 'Cancelling…' : `Cancel All (${working.length})`}
              </button>
            )}
          </>
        ) : (
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-ink-2" title="Only orders that traded (fully or partly)">
            <input type="checkbox" checked={fillsOnly} onChange={(e) => setFillsOnly(e.target.checked)} className="accent-[#3987e5]" />
            Fills Only
          </label>
        )}
      </div>
      <div ref={list} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-4 pb-3">
        {err && tab !== 'recent' && <p className="rounded-lg border border-down/40 bg-down/5 px-3 py-2 text-[12px] text-down">Couldn't read orders: {err}</p>}
        {loading && [0, 1].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl border border-hairline bg-surface" />)}
        {!loading && rows.length === 0 && (
          <p className="py-8 text-center text-[13px] text-ink-muted">
            {tab === 'working'
              ? 'Nothing working: every order has filled or ended.'
              : fillsOnly
                ? 'No fills here.'
                : tab === 'today'
                  ? 'No finished orders today.'
                  : 'No earlier orders.'}
          </p>
        )}
        {!loading &&
          rows.map((o, i) => (
            <OrderCard key={o.order_id} o={o} i={i} quote={lasts.get(o.code)} plan={plans.get(o.order_id)} shielded={protectedCodes.has(o.code)} onChanged={onChanged} onNavigate={onClose} />
          ))}
      </div>
      <div className="flex items-center gap-3 border-t border-hairline px-4 py-2.5 text-[12px]">
        <GoLink href="#/account" onClick={onClose}>
          Order History
        </GoLink>
        {watched > 0 && (
          <span className="text-ink-muted" title="Positions the app watches for a stop / target / trail (Account → Working Orders & Exits)">
            🛡 {watched} exit{watched === 1 ? '' : 's'} watched
          </span>
        )}
      </div>
    </div>
  )
  return createPortal(
    compact ? (
      <div ref={overlay} className="contents">
        <div onClick={onClose} className="ui-fade fixed inset-0 z-[54] touch-none bg-black/50" aria-hidden />
        {body}
      </div>
    ) : (
      body
    ),
    document.body,
  )
}

/** Prices next to a working limit order and how far price must move to
 *  trigger it, measured from the freshest print (extended hours when the
 *  regular session is shut). */
function LimitGap({ limit, buy, quote }: { limit: number; buy: boolean; quote: Quote }) {
  const last = quote.last_price as number
  const regular = !quote.code.startsWith('US.') || usSession() === 'open'
  const ext = regular ? null : pickExtendedHours(quote)
  const ref = ext?.price ?? last
  const refName = ext ? ext.full.toLowerCase() : regular ? 'the price' : 'the last close'
  const reached = buy ? ref <= limit : ref >= limit
  // the move still needed, as a % of where price is NOW
  const need = Math.abs((ref - limit) / ref) * 100
  const pct = (v: number | null | undefined) => (v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`)
  const cells: { label: string; value: number; sub?: string; up?: boolean | null; hl?: boolean }[] = [
    { label: regular ? 'Now' : 'Last Close', value: last, sub: pct(quote.change_pct), up: quote.change_pct == null ? null : quote.change_pct >= 0 },
  ]
  if (ext) cells.push({ label: `${ext.icon} ${ext.label === 'Pre-mkt' ? 'Pre-Market' : 'After-Hours'}`, value: ext.price, sub: pct(ext.changePct), up: ext.changePct == null ? null : ext.up })
  cells.push({ label: 'Your Limit', value: limit, hl: true })
  return (
    <div className="mt-2 space-y-1.5">
      <div className={`grid gap-1 rounded-lg border border-hairline bg-page/40 p-1 ${cells.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {cells.map((c) => (
          <div key={c.label} className={`min-w-0 rounded-md px-2 py-1 ${c.hl ? 'bg-brand/10' : ''}`}>
            <span className="block truncate text-[10.5px] text-ink-muted">{c.label}</span>
            <span className={`block text-[13px] font-bold tabular-nums ${c.hl ? 'text-brand' : 'text-ink'}`}>{money(c.value)}</span>
            {c.sub && <span className={`block text-[10.5px] tabular-nums ${c.up == null ? 'text-ink-muted' : c.up ? 'text-up' : 'text-down'}`}>{c.sub}</span>}
          </div>
        ))}
      </div>
      <p className="text-[11.5px] tabular-nums">
        {reached ? (
          <span className="text-up">
            {regular
              ? 'At your limit, should fill'
              : `${ext ? ext.full : 'The last close'} is at your limit: it fills at the 9:30 AM ET open if price stays there`}
          </span>
        ) : (
          <span className={need > 5 ? 'text-warn' : 'text-ink-2'}>
            Needs a <b className="font-semibold">{need.toFixed(1)}% {buy ? 'drop' : 'rise'}</b> to trigger
            <span className="text-ink-muted">
              {' '}({refName} {money(ref)} is {buy ? 'above' : 'below'} your limit {money(limit)})
            </span>
          </span>
        )}
      </p>
    </div>
  )
}

function OrderCard({
  o,
  i,
  quote,
  plan,
  shielded,
  onChanged,
  onNavigate,
}: {
  o: OrderRow
  i: number
  /** the ticker's quote (working orders only) */
  quote?: Quote
  plan?: OrderPlan
  shielded: boolean
  onChanged: () => void
  onNavigate: () => void
}) {
  const canWrite = useCanWrite()
  const confirm = useConfirm()
  const [edit, setEdit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const st = status(o)
  const buy = o.trd_side.startsWith('BUY')
  const qty = o.qty ?? 0
  const filled = o.dealt_qty ?? 0
  const live = WORKING.has(o.order_status ?? '')
  const market = o.order_type === 'MARKET'
  const pct = qty > 0 ? Math.min(100, (filled / qty) * 100) : 0

  const cancel = async () => {
    const ok = await confirm({
      title: `Cancel ${buy ? 'buy' : 'sell'} ${qty} ${displayCode(o.code)}?`,
      message: `Paper order #${o.order_id}${o.price ? ` at ${money(o.price)}` : ''}. The unfilled part is cancelled.`,
      confirmLabel: 'Cancel Order',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    setBusy(true)
    try {
      await cancelPaperOrder(o.order_id)
      pushToast(`Cancelled order #${o.order_id}`, { tone: 'success' })
      onChanged()
    } catch (e) {
      pushToast(`Cancel failed: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    const px = Number(edit)
    if (!(px > 0)) return
    setBusy(true)
    try {
      await modifyPaperOrder(o.order_id, qty, px)
      pushToast(`Order #${o.order_id} → ${qty} @ ${px}`, { tone: 'success' })
      setEdit(null)
      onChanged()
    } catch (e) {
      pushToast(`Edit failed: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`ui-rise rounded-xl border bg-surface p-3 ${live ? 'border-warn/30' : 'border-hairline'} ${busy ? 'opacity-60' : ''}`} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 rounded px-1.5 py-px text-[10px] font-bold uppercase ${buy ? 'bg-up/15 text-up' : 'bg-down/15 text-down'}`}>{buy ? 'Buy' : 'Sell'}</span>
        <div className="min-w-0 flex-1">
          <a href={stockHref(o.code, 'paper')} onClick={onNavigate} className="text-[14px] font-bold text-ink ticker-link">
            {displayCode(o.code)}
          </a>
          {o.stock_name && <span className="ml-1.5 truncate text-[11.5px] text-ink-muted">{o.stock_name}</span>}
          <p className="text-[12.5px] tabular-nums text-ink-2">
            {qty} {market ? 'at market' : o.price ? `@ ${money(o.price)}` : ''}
            {filled > 0 && o.dealt_avg_price ? <span className="text-ink-muted"> · filled {filled} @ {money(o.dealt_avg_price)}</span> : null}
          </p>
        </div>
        <span title={st.tip} className={`shrink-0 rounded-full border px-2 py-px text-[10.5px] font-semibold ${TONE[st.tone]}`}>
          {live && <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-current align-middle" />}
          {st.label}
        </span>
      </div>
      {/* where the market is vs a working limit: a buy fills once price comes
          DOWN to it, a sell once price comes UP to it. Outside the session the
          freshest print is the pre-market / after-hours one, not the close. */}
      {live && !market && o.price && quote?.last_price != null && (
        <LimitGap limit={o.price} buy={buy} quote={quote} />
      )}
      {/* fill progress: how much of the order is done */}
      {(live || st.tone === 'part' || filled > 0) && qty > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge/60">
            <div className={`h-full rounded-full transition-[width] duration-500 ${filled >= qty ? 'bg-up' : 'bg-brand'}`} style={{ width: `${Math.max(pct, live ? 2 : 0)}%` }} />
          </div>
          <span className="text-[10.5px] tabular-nums text-ink-muted">
            {filled}/{qty}
          </span>
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-muted">
        <span>{when(o.updated_time ?? o.create_time)}</span>
        {plan && (
          <span className="text-ink-2" title={[plan.stop != null ? `Stop: ${money(plan.stop)}` : '', plan.target != null ? `Target: ${money(plan.target)}` : '', plan.note ? `Note: ${plan.note}` : ''].filter(Boolean).join('\n') || undefined}>
            · {planLabel(plan)}
            {plan.stop != null && <span className="ml-1 text-down">SL {money(plan.stop)}</span>}
            {plan.target != null && <span className="ml-1 text-up">TP {money(plan.target)}</span>}
          </span>
        )}
        {shielded && buy && (
          <span className="text-brand" title="An app-managed exit watches this position (stop / target / trail)">
            · 🛡 protected
          </span>
        )}
        {live && (
          <span className="ml-auto flex items-center gap-1">
            {edit != null ? (
              <>
                <input
                  autoFocus
                  type="number"
                  step="0.01"
                  value={edit}
                  onChange={(e) => setEdit(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void save()
                    if (e.key === 'Escape') setEdit(null)
                  }}
                  aria-label="New limit price"
                  className="w-20 rounded border border-edge bg-page px-1.5 py-0.5 text-[11.5px] tabular-nums text-ink"
                />
                <button type="button" onClick={() => void save()} disabled={busy || !(Number(edit) > 0)} className="cursor-pointer rounded border border-up/50 px-1.5 py-0.5 font-semibold text-up disabled:opacity-40">
                  Save
                </button>
                <button type="button" onClick={() => setEdit(null)} className="cursor-pointer px-1 text-ink-muted hover:text-ink">
                  ✕
                </button>
              </>
            ) : (
              <>
                {!market && (
                  <button
                    type="button"
                    disabled={!canWrite || busy}
                    title={canWrite ? 'Change the limit price' : CANNOT_WRITE_HINT}
                    onClick={() => setEdit(String(o.price ?? ''))}
                    className="cursor-pointer rounded border border-edge px-1.5 py-0.5 font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
                  >
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canWrite || busy}
                  title={canWrite ? 'Cancel the unfilled part' : CANNOT_WRITE_HINT}
                  onClick={() => void cancel()}
                  className="cursor-pointer rounded border border-down/40 px-1.5 py-0.5 font-semibold text-down hover:bg-down/10 disabled:opacity-40"
                >
                  Cancel
                </button>
              </>
            )}
          </span>
        )}
      </div>
    </div>
  )
}
