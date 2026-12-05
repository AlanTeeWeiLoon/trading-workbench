// The retention-cleanup consent prompt. On app open it asks the backend what is
// past its keep-for window; if anything is, it pops a modal listing each module
// and only deletes what the user approves. "Not now" snoozes it for the rest of
// the day (stored by date in localStorage), so a rejection re-asks tomorrow —
// never twice the same day, but never forgotten either.
import { useEffect, useMemo, useState } from 'react'
import { getCleanupPreview, runCleanup } from '../../api/client'
import type { CleanupModule } from '../../types'
import { pushToast } from '../../lib/toast'
import { Modal } from '../ui/Modal'

const SNOOZE_KEY = 'cleanup.snoozedOn' // localStorage: YYYY-MM-DD it was dismissed

const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local

function snoozedToday(): boolean {
  try {
    return localStorage.getItem(SNOOZE_KEY) === today()
  } catch {
    return false
  }
}
function snoozeForToday() {
  try {
    localStorage.setItem(SNOOZE_KEY, today())
  } catch {
    /* private mode / quota — worst case it re-asks this session */
  }
}

export function CleanupPrompt() {
  const [modules, setModules] = useState<CleanupModule[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  // One-shot check at startup (skip entirely if already snoozed today).
  useEffect(() => {
    if (snoozedToday()) return
    let alive = true
    getCleanupPreview()
      .then((pv) => {
        if (!alive) return
        const eligible = pv.modules.filter((m) => m.eligible > 0)
        if (eligible.length === 0) return
        setModules(eligible)
        setChosen(new Set(eligible.map((m) => m.key))) // default: all on
        setOpen(true)
      })
      .catch(() => {
        /* backend not ready / offline — just don't prompt */
      })
    return () => {
      alive = false
    }
  }, [])

  const selectedCount = useMemo(
    () => (modules ?? []).filter((m) => chosen.has(m.key)).reduce((n, m) => n + m.eligible, 0),
    [modules, chosen],
  )

  if (!open || !modules) return null

  const toggle = (key: string) =>
    setChosen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const dismiss = () => {
    snoozeForToday()
    setOpen(false)
  }

  const clean = async () => {
    if (busy || chosen.size === 0) return
    setBusy(true)
    try {
      const res = await runCleanup([...chosen])
      const bits = [`Removed ${res.total} item${res.total === 1 ? '' : 's'}`]
      if (res.files_removed > 0) bits.push(`${res.files_removed} screenshot folder${res.files_removed === 1 ? '' : 's'}`)
      pushToast(bits.join(' · '), { tone: 'success' })
      snoozeForToday() // handled today; don't re-ask until tomorrow
      setOpen(false)
    } catch (e) {
      pushToast(`Cleanup failed — ${(e as Error).message}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={dismiss}
      title="🧹 Clean up old data"
      subtitle="Nothing is deleted until you approve it below"
      width="max-w-lg"
    >
      <p className="text-[13px] leading-relaxed text-ink-2">
        These modules hold data past their keep-for window. Cleaning permanently deletes those rows
        and any saved screenshots. Your Notes, saved backtests, orders and newsletters are never
        touched.
      </p>

      <ul className="mt-4 space-y-2">
        {modules.map((m) => {
          const on = chosen.has(m.key)
          return (
            <li key={m.key}>
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                  on ? 'border-edge bg-surface' : 'border-hairline opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(m.key)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-brand"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-ink">{m.label}</span>
                    <span className="shrink-0 text-[12px] font-semibold text-warn">
                      {m.eligible} item{m.eligible === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-ink-muted">
                    older than {m.period}
                    {m.oldest ? ` · oldest ${m.oldest}` : ''}
                  </div>
                </div>
              </label>
            </li>
          )
        })}
      </ul>

      <div className="mt-5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={dismiss}
          disabled={busy}
          className="cursor-pointer rounded-lg border border-edge px-4 py-2 text-sm font-semibold text-ink-2 hover:text-ink disabled:opacity-50"
        >
          Not now
        </button>
        <button
          type="button"
          onClick={clean}
          disabled={busy || chosen.size === 0}
          className="cursor-pointer rounded-lg bg-down px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Cleaning…' : `Clean up ${selectedCount} item${selectedCount === 1 ? '' : 's'}`}
        </button>
      </div>
    </Modal>
  )
}
