// Quick actions on the levels a source named: tap a level chip for "Set alert"
// (a moomoo price reminder - the direction comes from today's price, never
// from the label) or "Add line to chart" (a saved horizontal level on the
// stock's chart, labelled with the source). Used on the Insight level cards
// and the stock page's What the Sources Say.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createAlert, createChartDrawing, getQuotes } from '../../api/client'
import { useTickerTags } from '../../hooks/useTickerTags'
import { levelAdded, linePending, lineSettled } from '../../lib/chartEvents'
import { extractLevels, LEVEL_META, type PlanLevel } from '../../lib/planLevels'
import { useCanWrite } from '../../lib/pwa'

// One quote per code for the whole page (every card on Insight asks).
const quoteCache = new Map<string, { at: number; p: Promise<number | null> }>()
function lastPrice(code: string): Promise<number | null> {
  const hit = quoteCache.get(code)
  if (hit && Date.now() - hit.at < 60_000) return hit.p
  const p = getQuotes([code])
    .then((q) => q[0]?.last_price ?? null)
    .catch(() => null)
  quoteCache.set(code, { at: Date.now(), p })
  return p
}

type Plan = { support?: string | null; resistance?: string | null; entry?: string | null; stop?: string | null; note?: string | null }

const fmt = (v: number) => (v >= 100 ? v.toFixed(v % 1 ? 2 : 0) : v.toFixed(2).replace(/\.?0+$/, ''))

export function LevelActions({ code, plan, source, date }: { code: string; plan: Plan; source: string; date?: string | null }) {
  const [last, setLast] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    lastPrice(code).then((v) => alive && setLast(v))
    return () => {
      alive = false
    }
  }, [code])
  const levels = extractLevels(plan, last)
  if (!levels.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.preventDefault()}>
      <span className="mr-0.5 text-[10.5px] font-medium text-ink-muted">Levels</span>
      {levels.map((l) => (
        <LevelChip key={`${l.kind}-${l.price}`} code={code} level={l} last={last} source={source} date={date} />
      ))}
    </div>
  )
}

function LevelChip({ code, level, last, source, date }: { code: string; level: PlanLevel; last: number | null; source: string; date?: string | null }) {
  const canWrite = useCanWrite()
  const { alertsFor, drawingsFor, refreshDrawings, refreshAlerts } = useTickerTags()
  const [open, setOpen] = useState(false)
  // the menu floats above the page (a portal), so a card's clipped edge can't cut it off
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const menuRef = useRef<HTMLSpanElement>(null)
  const [added, setAdded] = useState<{ alert?: boolean; line?: boolean }>({})
  // already there (an alert / a line within 0.1% of this price): nothing to add
  const near = (v: number | null | undefined) => v != null && Math.abs(v / level.price - 1) < 0.001
  const hasAlert = alertsFor(code).some((a) => near(a.value))
  const hasLine = drawingsFor(code).some((d) => d.kind === 'hline' && near(d.price))
  // `added` only bridges the gap until the shared lists catch up; after that
  // they decide - so a line or alert deleted on the chart frees the chip again
  // (it used to stay "already on the chart" for the whole visit)
  useEffect(() => setAdded((a) => (a.line ? { ...a, line: false } : a)), [hasLine])
  useEffect(() => setAdded((a) => (a.alert ? { ...a, alert: false } : a)), [hasAlert])
  const done = { alert: added.alert || hasAlert, line: added.line || hasLine }
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<HTMLSpanElement>(null)
  const m = LEVEL_META[level.kind]
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) =>
      !ref.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node) && setOpen(false)
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', off)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', off)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])
  const up = last != null ? level.price > last : level.kind === 'resistance' || level.kind === 'target'
  const label = `${source} ${m.zh}`
  const run = async (what: 'alert' | 'line') => {
    setErr(null)
    try {
      if (what === 'alert') {
        await createAlert({
          code, value: level.price, freq: 'ONCE', reminder_type: up ? 'PRICE_UP' : 'PRICE_DOWN',
          note: `${label} ${fmt(level.price)}${date ? ` · ${date}` : ''}`,
        })
      } else {
        // draw it on the chart now: the save also arms the line's moomoo alert,
        // which takes a few seconds (the chart used to wait for that)
        const origin = { source, date: date ?? null, level: level.kind }
        setOpen(false)
        setAdded((x) => ({ ...x, line: true }))
        linePending({ code, price: level.price, color: m.color, style: m.style, label, origin })
        try {
          const d = await createChartDrawing({ code, kind: 'hline', price: level.price, color: m.color, style: m.style, label, origin })
          // the line arrives with its own alert: mark that done too
          if (d.auto_alert && /^[≥≤]/.test(d.auto_alert)) setAdded((x) => ({ ...x, alert: true }))
        } finally {
          lineSettled(code)
          refreshDrawings()
          refreshAlerts()
        }
        return
      }
      setAdded((d) => ({ ...d, [what]: true }))
      setOpen(false)
      levelAdded(code, what)
      refreshAlerts()
    } catch (e) {
      setAdded((d) => ({ ...d, [what]: false }))
      setErr((e as Error).message.replace(/^\d+:\s*/, ''))
      setOpen(true)
    }
  }
  const dist = last ? ((level.price / last - 1) * 100) : null
  return (
    <span ref={ref} className="relative">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          const W = 224 // w-56
          const left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8))
          // open below, or above when there's no room under the chip
          setPos(window.innerHeight - r.bottom < 150 ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
          setOpen((o) => !o)
        }}
        title={`${m.label} ${fmt(level.price)} — from: ${level.text}`}
        className="inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[11px] font-semibold tabular-nums hover:brightness-125"
        style={{ borderColor: `${m.color}66`, background: `${m.color}14`, color: m.color }}
      >
        {m.zh} {fmt(level.price)}
        {(done.alert || done.line) && <span className="text-[10px]">{done.alert ? '🔔' : ''}{done.line ? '📏' : ''}</span>}
      </button>
      {open && pos && createPortal(
        <span
          ref={menuRef}
          role="menu"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          className="tip-surface fixed z-[80] flex w-56 flex-col gap-1 !p-1.5 text-left"
          style={{ position: 'fixed', pointerEvents: 'auto', left: pos.left, top: pos.top, bottom: pos.bottom }}
        >
          <span className="px-1.5 pt-0.5 text-[11px] text-ink-muted">
            {m.label} <b className="text-ink">{fmt(level.price)}</b>
            {dist != null && <> · {dist > 0 ? '+' : ''}{dist.toFixed(1)}% from {fmt(last!)}</>}
          </span>
          <button
            type="button"
            disabled={!canWrite || done.alert}
            onClick={() => run('alert')}
            className="rounded-md px-2 py-1.5 text-left text-[12.5px] text-ink hover:bg-edge/60 disabled:opacity-50"
          >
            {done.alert ? `✓ Alert already set at ${fmt(level.price)}` : `🔔 Set alert · Price ${up ? '≥' : '≤'} ${fmt(level.price)}`}
          </button>
          <button
            type="button"
            disabled={!canWrite || done.line}
            onClick={() => run('line')}
            className="rounded-md px-2 py-1.5 text-left text-[12.5px] text-ink hover:bg-edge/60 disabled:opacity-50"
          >
            {done.line ? `✓ Line already on the chart at ${fmt(level.price)}` : '📏 Add line to chart'}
          </button>
          {err && <span className="px-1.5 text-[11px] text-down">{err}</span>}
        </span>,
        document.body,
      )}
    </span>
  )
}
