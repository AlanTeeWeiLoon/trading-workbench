import { useState } from 'react'
import { createAlert } from '../../api/client'
import { useTickerTags } from '../../hooks/useTickerTags'
import { levelAdded } from '../../lib/chartEvents'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { PatternMatchRow } from '../../types'

/** One tap: a moomoo price alert at a FORMING pattern's breakout level (≥ for
 *  a bullish shape, ≤ for a bearish one), so the breakout finds you instead of
 *  you rescanning. Shows 🔔 Set once an alert already sits at that price. */
export function BreakoutAlertButton({ r }: { r: PatternMatchRow }) {
  const canWrite = useCanWrite()
  const { alertsFor } = useTickerTags()
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState(false)
  const bull = r.direction === 'bullish'
  const set = made || alertsFor(r.code).some((a) => a.value != null && Math.abs(a.value / r.breakout - 1) < 0.002)
  if (r.status !== 'forming') return null
  const add = async () => {
    setBusy(true)
    try {
      await createAlert({
        code: r.code,
        value: r.breakout,
        freq: 'ONCE',
        reminder_type: bull ? 'PRICE_UP' : 'PRICE_DOWN',
        note: `${r.name} breakout ${r.breakout}`.slice(0, 60),
      })
      setMade(true)
      levelAdded(r.code, 'alert')
      pushToast(`Alert set · ${r.code.replace(/^US\./, '')} ${bull ? '≥' : '≤'} ${r.breakout}`, { tone: 'success' })
    } catch (e) {
      const msg = e instanceof Error ? e.message.replace(/^\d+:\s*/, '') : String(e)
      if (!/^409/.test(e instanceof Error ? e.message : '')) pushToast(`Alert not set: ${msg}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      onClick={add}
      disabled={set || busy || !canWrite}
      title={
        !canWrite
          ? CANNOT_WRITE_HINT
          : set
            ? `A price alert already sits at the breakout level ${r.breakout}`
            : `Set a moomoo price alert at the breakout level: ${bull ? '≥' : '≤'} ${r.breakout}`
      }
      className="shrink-0 cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:border-brand/60 hover:text-ink disabled:cursor-default disabled:opacity-60"
    >
      {set ? '🔔 Set' : busy ? '…' : '🔔 Alert'}
    </button>
  )
}
