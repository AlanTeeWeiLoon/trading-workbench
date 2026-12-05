import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { nudgeTicket, useTicketDraft, type DraftField, type TicketDraft } from '../../lib/orderTicket'
import type { ChartGeom } from './ChartCrosshair'

/** The floating order ticket's entry / stop / target on a chart that has a
 *  `ChartGeom` (StrategyChart): which lines to draw (following a drag live),
 *  and the mouse + touch grab that sends a dropped line's price back to the
 *  ticket. The full stock chart (Charts.tsx) has its own copy wired into its
 *  pan / alert / order gestures. */
export function useTicketLines(
  boxRef: RefObject<HTMLElement | null>,
  geomRef: RefObject<ChartGeom | null>,
  code: string | null | undefined,
) {
  const draft = useTicketDraft()
  const here: TicketDraft | null = code && draft && draft.code === code ? draft : null
  const [drag, setDrag] = useState<{ f: DraftField; price: number } | null>(null)
  const lines = useMemo(() => {
    if (!here) return []
    const out: { f: DraftField; price: number }[] = []
    for (const f of ['entry', 'stop', 'target'] as const) {
      const v = drag?.f === f ? drag.price : here[f]
      if (v != null && v > 0) out.push({ f, price: v })
    }
    return out
  }, [here, drag])

  const yOf = (p: number): number | null => {
    const g = geomRef.current
    if (!g) return null
    const a = g.invert(g.top)
    const b = g.invert(g.bottom)
    return a === b ? null : g.top + ((p - a) / (b - a)) * (g.bottom - g.top)
  }
  const priceAt = (clientY: number): number | null => {
    const g = geomRef.current
    const el = boxRef.current
    if (!g || !el) return null
    const y = Math.min(g.bottom, Math.max(g.top, clientY - el.getBoundingClientRect().top))
    return Math.round(g.invert(y) * 100) / 100
  }
  const hit = (clientY: number, reach = 7) => {
    const el = boxRef.current
    if (!el || lines.length === 0) return null
    const y = clientY - el.getBoundingClientRect().top
    let best: { line: (typeof lines)[number]; d: number } | null = null
    for (const l of lines) {
      const ly = yOf(l.price)
      if (ly == null) continue
      const d = Math.abs(ly - y)
      if (d <= reach && (!best || d < best.d)) best = { line: l, d }
    }
    return best?.line ?? null
  }
  const drop = (f: DraftField, price: number | null) => {
    if (price != null) nudgeTicket(f, price)
    // hold the line where it was dropped until the ticket republishes it
    setTimeout(() => setDrag(null), 60)
  }

  /** Call first in the chart's mousedown: true when it grabbed a line. */
  const onMouseDown = (e: React.MouseEvent): boolean => {
    if (e.button !== 0) return false
    const l = hit(e.clientY)
    if (!l) return false
    e.preventDefault()
    e.stopPropagation()
    let price: number | null = null
    const move = (ev: MouseEvent) => {
      price = priceAt(ev.clientY)
      if (price != null) setDrag({ f: l.f, price })
      document.body.style.cursor = 'ns-resize'
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.style.cursor = ''
      drop(l.f, price)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return true
  }

  // Touch: a finger on a line drags it instead of panning (capture phase).
  const hitRef = useRef(hit)
  hitRef.current = hit
  const priceRef = useRef(priceAt)
  priceRef.current = priceAt
  const has = lines.length > 0
  useEffect(() => {
    const el = boxRef.current
    if (!el || !has) return
    let cur: { f: DraftField; price: number | null } | null = null
    const move = (e: TouchEvent) => {
      if (!cur || e.touches.length !== 1) return
      e.preventDefault()
      cur.price = priceRef.current(e.touches[0].clientY)
      if (cur.price != null) setDrag({ f: cur.f, price: cur.price })
    }
    const end = () => {
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
      if (cur) drop(cur.f, cur.price)
      cur = null
    }
    const begin = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      const l = hitRef.current(e.touches[0].clientY, 16)
      if (!l) return
      e.stopImmediatePropagation()
      e.preventDefault()
      cur = { f: l.f, price: null }
      window.addEventListener('touchmove', move, { passive: false })
      window.addEventListener('touchend', end)
      window.addEventListener('touchcancel', end)
    }
    el.addEventListener('touchstart', begin, { capture: true, passive: false })
    return () => {
      el.removeEventListener('touchstart', begin, { capture: true })
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end)
      window.removeEventListener('touchcancel', end)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [has])

  return { here, lines, onMouseDown, hit, dragging: drag != null }
}
