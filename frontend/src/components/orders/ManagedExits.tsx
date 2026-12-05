import { usePageVisible } from '../../lib/pageVisible'
import { useEffect, useState } from 'react'
import {
  createManagedExit,
  getEarnings,
  getExitsPaused,
  getManagedExits,
  patchManagedExit,
  setExitsPaused,
} from '../../api/client'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { ManagedExit } from '../../types'
import { Modal } from '../ui/Modal'
import { ORDERS_CHANGED } from './OrderWatcher'

/* App-managed exits (roadmap T3): the stop / target the paper account can't
 * hold. The backend's exit-watch thread checks the price every minute in US
 * regular hours and sends a MARKET exit when a level is crossed (moving the
 * stop to breakeven at +1R if asked). It runs on the PC — so it only works
 * while the PC and the backend are up, which the panel says plainly. */

const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'Watching', cls: 'border-up/50 text-up' },
  firing: { label: 'Sending', cls: 'border-warn/50 text-warn' },
  fired: { label: 'Exited', cls: 'border-edge text-ink-2' },
  done: { label: 'Closed', cls: 'border-edge text-ink-muted' },
  cancelled: { label: 'Cancelled', cls: 'border-edge text-ink-muted' },
  error: { label: 'Failed', cls: 'border-down/50 text-down' },
}

const px = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? v.toFixed(1) : v.toFixed(2))

/** The date `n` trading days (Mon–Fri) after today — a time exit's day. */
export function tradingDaysAhead(n: number, from = new Date()): string {
  const d = new Date(from)
  let left = n
  while (left > 0) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) left--
  }
  return d.toISOString().slice(0, 10)
}

/** Earnings inside the hold: a reason to close first (the strategy rule
 *  "exit before earnings"). Within 10 days, or before the time exit. */
export function earningsWarning(next: string | null | undefined, timeExit?: string | null): string | null {
  if (!next) return null
  const days = Math.round((new Date(next).getTime() - Date.now()) / 86_400_000)
  if (days < 0) return null
  if (days <= 10 || (timeExit && next <= timeExit))
    return `Earnings on ${next}${days <= 10 ? ` (${days}d)` : ''} — the rules say exit before earnings.`
  return null
}

export function ManagedExits({ code, compact = false }: { code?: string; compact?: boolean }) {
  const [rows, setRows] = useState<ManagedExit[] | null>(null)
  const [paused, setPaused] = useState(false)
  const [tick, setTick] = useState(0)
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ stop: string; target: string }>({ stop: '', target: '' })
  const canWrite = useCanWrite()

  useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    window.addEventListener(ORDERS_CHANGED, bump)
    window.addEventListener(EXITS_CHANGED, bump)
    return () => {
      window.removeEventListener(ORDERS_CHANGED, bump)
      window.removeEventListener(EXITS_CHANGED, bump)
    }
  }, [])
  const pageVisible = usePageVisible() // paused on a kept-but-hidden page; re-reads on return
  useEffect(() => {
    if (!pageVisible) return
    let alive = true
    getManagedExits(code)
      .then((r) => alive && setRows(r))
      .catch(() => alive && setRows([]))
    getExitsPaused()
      .then((p) => alive && setPaused(p))
      .catch(() => {})
    const t = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [code, tick, pageVisible])

  const live = (rows ?? []).filter((r) => r.status === 'active' || r.status === 'firing' || r.status === 'error')
  const [earn, setEarn] = useState<Record<string, string | null>>({})
  const liveCodes = [...new Set(live.map((r) => r.code))].sort().join(',')
  useEffect(() => {
    if (!liveCodes) return
    let alive = true
    for (const c of liveCodes.split(',')) {
      getEarnings(c)
        .then((e) => alive && setEarn((m) => ({ ...m, [c]: e.next_date })))
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [liveCodes])
  const recent = (rows ?? []).filter((r) => r.status === 'fired').slice(0, 3)
  if (!rows || (live.length === 0 && recent.length === 0)) return null

  const act = async (id: number, body: Parameters<typeof patchManagedExit>[1], msg: string) => {
    try {
      await patchManagedExit(id, body)
      pushToast(msg, { tone: 'success' })
      setEditing(null)
      setTick((n) => n + 1)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }
  const togglePause = async () => {
    try {
      setPaused(await setExitsPaused(!paused))
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    }
  }

  const field = 'w-20 rounded border border-edge bg-page px-1.5 py-0.5 text-xs tabular-nums text-ink'
  const small = 'cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40'
  return (
    <div className="rounded-xl border border-[#3987e5]/40 bg-[#3987e5]/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6aa8f0]">
          🛡 App-Managed Exits{live.length > 0 && ` (${live.length})`}
        </h4>
        <span className="text-[11px] text-ink-muted">
          checked every minute in US hours · only while the PC is on
        </span>
        <button
          type="button"
          disabled={!canWrite}
          onClick={togglePause}
          title={paused ? 'Resume: exits will be sent again' : 'Pause: no exit will be sent until resumed'}
          className={`${small} ml-auto ${paused ? 'border-warn/60 bg-warn/10 text-warn' : 'border-edge text-ink-2 hover:text-ink'}`}
        >
          {paused ? '▶ Resume All' : '⏸ Pause All'}
        </button>
      </div>
      {paused && <p className="mb-2 text-[12px] text-warn">Paused — no exit will be sent until you resume.</p>}
      <ul className="divide-y divide-hairline text-sm">
        {[...live, ...(compact ? [] : recent)].map((r) => {
          const st = STATUS[r.status] ?? STATUS.active
          const isEdit = editing === r.id
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
              {!code && <span className="font-semibold text-ink">{displayCode(r.code)}</span>}
              <span className={`text-[11px] font-bold ${r.long ? 'text-up' : 'text-down'}`}>{r.long ? 'LONG' : 'SHORT'}</span>
              {isEdit ? (
                <>
                  <span className="text-[11px] text-ink-muted">Stop</span>
                  <input className={field} type="number" step="0.01" value={draft.stop} onChange={(e) => setDraft((d) => ({ ...d, stop: e.target.value }))} />
                  <span className="text-[11px] text-ink-muted">Target</span>
                  <input className={field} type="number" step="0.01" value={draft.target} placeholder="none" onChange={(e) => setDraft((d) => ({ ...d, target: e.target.value }))} />
                </>
              ) : (
                <span className="tabular-nums text-[12.5px] text-ink-2">
                  Stop <span className="font-semibold text-down">{px(r.stop)}</span>
                  {r.initial_stop != null && r.stop !== r.initial_stop && <span className="text-ink-muted"> (was {px(r.initial_stop)})</span>}
                  {' · '}Target <span className="font-semibold text-up">{px(r.target)}</span>
                  {r.breakeven_at_r ? <span className="text-ink-muted"> · BE at +{r.breakeven_at_r}R</span> : null}
                  {trailText(r) ? (
                    <span className="text-ink-muted">
                      {' '}
                      · {trailText(r)}
                      {r.high_water != null ? ` (best ${px(r.high_water)})` : ''}
                    </span>
                  ) : null}
                  {r.time_exit_date ? <span className="text-ink-muted"> · close by {r.time_exit_date}</span> : null}
                  {r.qty ? <span className="text-ink-muted"> · {r.qty} {r.qty === 1 ? 'share' : 'shares'}</span> : null}
                  {!r.seen_position && r.status === 'active' && <span className="text-ink-muted"> · waiting for the entry to fill</span>}
                </span>
              )}
              <span className={`rounded-full border px-1.5 py-px text-[10.5px] font-semibold ${st.cls}`}>
                {st.label}
                {r.status === 'fired' && r.fired_reason ? ` · ${r.fired_reason}` : ''}
              </span>
              {r.status === 'error' && r.last_error && (
                <span className="w-full text-[11px] text-down">{r.last_error}</span>
              )}
              {r.status === 'active' && earningsWarning(earn[r.code], r.time_exit_date) && (
                <span className="w-full text-[11px] text-warn">⚠ {earningsWarning(earn[r.code], r.time_exit_date)}</span>
              )}
              <span className="ml-auto flex gap-1">
                {(r.status === 'active' || r.status === 'error') &&
                  (isEdit ? (
                    <>
                      <button
                        type="button"
                        className={`${small} border-up/50 text-up`}
                        onClick={() =>
                          act(
                            r.id,
                            {
                              stop: draft.stop ? Number(draft.stop) : undefined,
                              target: draft.target ? Number(draft.target) : undefined,
                              clear_target: draft.target === '',
                            },
                            `Exit levels updated · ${displayCode(r.code)}`,
                          )
                        }
                      >
                        Save
                      </button>
                      <button type="button" className={`${small} border-edge text-ink-muted`} onClick={() => setEditing(null)}>
                        Back
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!canWrite}
                      title={canWrite ? undefined : CANNOT_WRITE_HINT}
                      className={`${small} border-edge text-ink-2 hover:text-ink`}
                      onClick={() => {
                        setDraft({ stop: r.stop != null ? String(r.stop) : '', target: r.target != null ? String(r.target) : '' })
                        setEditing(r.id)
                      }}
                    >
                      Edit
                    </button>
                  ))}
                {r.status === 'error' && (
                  <button type="button" disabled={!canWrite} className={`${small} border-warn/50 text-warn`} onClick={() => act(r.id, { rearm: true }, 'Exit re-armed')}>
                    Re-arm
                  </button>
                )}
                {(r.status === 'active' || r.status === 'error') && !isEdit && (
                  <button
                    type="button"
                    disabled={!canWrite}
                    className={`${small} border-down/50 text-down hover:bg-down/10`}
                    onClick={() => act(r.id, { cancel: true }, `Stopped managing ${displayCode(r.code)}`)}
                  >
                    Cancel
                  </button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* ---- trailing stop fields (shared by the order ticket and 🛡 Protect) -----
 *
 * The default is the backtest's measured best (docs/TRAILING_STOP_STUDY.md):
 * give back 1R from the best close, only once the trade is +1R, judged on the
 * day's close so an intraday spike can't wick it out. R needs a stop, so
 * without one the trail falls back to % / $. */

export type TrailUnit = 'r' | 'pct' | 'amount'
export interface TrailDraft {
  unit: TrailUnit
  value: string
  onClose: boolean
  from: string // start at +R ('' or 0 = from the start)
}
export const TRAIL_RECOMMENDED: TrailDraft = { unit: 'r', value: '1', onClose: true, from: '1' }

const isRecommended = (t: TrailDraft) =>
  t.unit === 'r' && Number(t.value) === 1 && t.onClose && Number(t.from) === 1

/** True when the draft is a trail that can actually be set. */
export const trailUsable = (t: TrailDraft, hasStop: boolean) =>
  Number(t.value) > 0 && (t.unit !== 'r' || hasStop)

/** The API fields for a draft (null type when off / unusable). */
export function trailBody(t: TrailDraft, hasStop: boolean) {
  if (!trailUsable(t, hasStop)) return { trail_type: null, trail_value: null }
  return {
    trail_type: t.unit,
    trail_value: Number(t.value),
    trail_on_close: t.onClose,
    trail_activate_r: hasStop && Number(t.from) > 0 ? Number(t.from) : null,
  }
}

/** "trail 1R from +1R · closes only" — how a saved exit's trail reads. */
export function trailText(r: ManagedExit): string | null {
  if (!r.trail_type || !r.trail_value) return null
  const v = r.trail_type === 'pct' ? `${r.trail_value}%` : r.trail_type === 'r' ? `${r.trail_value}R` : `$${r.trail_value}`
  return `trail ${v}${r.trail_activate_r ? ` from +${r.trail_activate_r}R` : ''}${r.trail_on_close ? ' · closes only' : ''}`
}

export function TrailFields({
  value: t,
  onChange,
  hasStop,
}: {
  value: TrailDraft
  onChange: (t: TrailDraft) => void
  hasStop: boolean
}) {
  const set = (p: Partial<TrailDraft>) => onChange({ ...t, ...p })
  const num = 'rounded border border-edge bg-page px-1.5 py-0.5 text-xs tabular-nums text-ink'
  const on = Number(t.value) > 0
  return (
    <div className="space-y-1 text-[12px] text-ink-muted">
      <div className="flex flex-wrap items-center gap-1.5">
        <span>Trail</span>
        <input
          type="number"
          step={t.unit === 'r' ? '0.25' : '0.5'}
          min="0"
          value={t.value}
          placeholder="off"
          onChange={(e) => set({ value: e.target.value })}
          className={`${num} w-14`}
          aria-label="Trailing distance"
        />
        <select
          value={t.unit}
          onChange={(e) => set({ unit: e.target.value as TrailUnit })}
          className={`${num} cursor-pointer`}
          aria-label="Trailing unit"
        >
          <option value="r" disabled={!hasStop}>
            R
          </option>
          <option value="pct">%</option>
          <option value="amount">$</option>
        </select>
        {hasStop && (
          <>
            <span>from +</span>
            <input
              type="number"
              step="0.5"
              min="0"
              value={t.from}
              placeholder="0"
              onChange={(e) => set({ from: e.target.value })}
              className={`${num} w-12`}
              aria-label="Start trailing at this many R"
              title="Don't trail until the trade is this many R in profit (0 = from the start)"
            />
            <span>R</span>
          </>
        )}
        <label
          className="flex cursor-pointer items-center gap-1"
          title="Judge the trail on the day's close (checked 15:50–16:00 New York), so an intraday spike can't take you out. The initial / breakeven stop still fires intraday."
        >
          <input
            type="checkbox"
            checked={t.onClose}
            onChange={(e) => set({ onClose: e.target.checked })}
            className="accent-[#3987e5]"
          />
          Closes Only
        </label>
        {hasStop &&
          (on && isRecommended(t) ? (
            <span
              className="rounded-full bg-warn/10 px-1.5 py-px text-[10.5px] font-semibold text-warn"
              title="The trailing-stop study's best: it improved every strategy and timeframe tested"
            >
              ★ Measured Best
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onChange(TRAIL_RECOMMENDED)}
              title="The backtest's measured best: give back 1R from the best close, from +1R, closes only"
              className="cursor-pointer rounded-full border border-warn/50 px-1.5 py-px text-[10.5px] font-semibold text-warn hover:bg-warn/10"
            >
              ★ Recommended
            </button>
          ))}
      </div>
      {on && t.unit === 'r' && !hasStop && (
        <p className="text-[11px] text-warn">A trail in R needs a stop — set one, or use % / $.</p>
      )}
    </div>
  )
}

/** Fired when an exit is created / changed outside the panel (ticket, Protect). */
export const EXITS_CHANGED = 'managed-exits-changed'

/** "🛡 Protect" for a position that has no exit yet: stop / target / BE, from
 *  the position's own cost and side. */
export function ProtectButton({ code, qty, cost, last }: { code: string; qty: number; cost: number | null; last: number | null }) {
  const canWrite = useCanWrite()
  const [open, setOpen] = useState(false)
  const long = qty > 0
  const ref = last ?? cost ?? 0
  const [stop, setStop] = useState('')
  const [target, setTarget] = useState('')
  const [be, setBe] = useState(true)
  const [trail, setTrail] = useState<TrailDraft>(TRAIL_RECOMMENDED)
  const [days, setDays] = useState('')
  const [busy, setBusy] = useState(false)
  const stopN = Number(stop)
  const targetN = Number(target)
  const bad =
    (!stop && !target && !trailUsable(trail, !!stop && !!cost) && !days) ||
    (stop !== '' && (long ? stopN >= ref : stopN <= ref)) ||
    (target !== '' && (long ? targetN <= ref : targetN >= ref))
  const save = async () => {
    setBusy(true)
    try {
      await createManagedExit({
        code,
        long,
        entry: cost,
        stop: stop ? stopN : null,
        target: target ? targetN : null,
        breakeven_at_r: be && stop && cost ? 1 : null,
        ...trailBody(trail, !!stop && !!cost),
        time_exit_date: days ? tradingDaysAhead(Number(days)) : null,
      })
      pushToast(`Protecting ${displayCode(code)} — app-managed exit set`, { tone: 'success' })
      window.dispatchEvent(new Event(EXITS_CHANGED))
      setOpen(false)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const field = 'w-full rounded-lg border border-edge bg-page px-2 py-1.5 text-sm tabular-nums text-ink'
  return (
    <>
      <button
        type="button"
        disabled={!canWrite}
        title="Set an app-managed stop / target"
        onClick={() => {
          setStop(ref ? (long ? ref * 0.95 : ref * 1.05).toFixed(2) : '')
          setTarget('')
          setBe(true)
          setTrail(TRAIL_RECOMMENDED)
          setDays('')
          setOpen(true)
        }}
        className="cursor-pointer rounded border border-[#3987e5]/50 px-1.5 py-0.5 text-[11px] font-semibold text-[#6aa8f0] hover:bg-[#3987e5]/10 disabled:opacity-40"
      >
        🛡
      </button>
      <Modal open={open} onClose={() => setOpen(false)} width="max-w-sm" title={`Protect ${displayCode(code)}`} subtitle={`${long ? 'Long' : 'Short'} ${Math.abs(qty)} · cost ${px(cost)} · last ${px(last)}`}>
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-[11px] uppercase tracking-wider text-ink-muted">Stop</span>
              <input className={field} type="number" step="0.01" value={stop} onChange={(e) => setStop(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] uppercase tracking-wider text-ink-muted">Target</span>
              <input className={field} type="number" step="0.01" value={target} placeholder="none" onChange={(e) => setTarget(e.target.value)} />
            </label>
          </div>
          <TrailFields value={trail} onChange={setTrail} hasStop={!!stop && !!cost} />
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-[11px] uppercase tracking-wider text-ink-muted">Close After (Trading Days)</span>
              <input className={field} type="number" step="1" min="1" value={days} placeholder="off" onChange={(e) => setDays(e.target.value)} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-ink-2">
            <input type="checkbox" checked={be} onChange={(e) => setBe(e.target.checked)} className="accent-brand" />
            Move the stop to breakeven at +1R
          </label>
          {bad && <p className="text-[12px] text-down">Set a stop below (long) / above (short) the price, a target past it, a trail or a time exit.</p>}
          <p className="text-[11.5px] text-ink-muted">
            The backend checks the price every minute in US hours and sells (or covers) the whole position at market when a
            level is hit. It only runs while the PC and backend are on — set 🔔 alerts at the same levels as a backup.
          </p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setOpen(false)} className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-muted hover:text-ink">
            Cancel
          </button>
          <button type="button" disabled={busy || bad || !canWrite} onClick={save} className="cursor-pointer rounded-lg bg-[#3987e5] px-3 py-1 text-xs font-bold text-white disabled:opacity-40">
            {busy ? 'Saving…' : 'Protect'}
          </button>
        </div>
      </Modal>
    </>
  )
}
