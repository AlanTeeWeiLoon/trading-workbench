import { useEffect, useState } from 'react'
import { getSetting, putSetting } from '../../api/client'
import { pushToast } from '../../lib/toast'

/* Quick Trade: saved order set-ups for the ticket. A preset is a dollar risk
 * (1R) plus HOW to place the stop (a multiple of the daily ATR, or a % from
 * the entry) and the target (an R multiple). Tapping one fills the limit at
 * the freshest price, the stop, the target and sizes the order so a stop-out
 * loses exactly the preset's risk. One preset can be the default, applied
 * the moment a fresh ticket opens. Saved as a server setting so the PC and
 * the phone share them. */

export type QuickPreset = {
  id: string
  name: string
  /** dollars lost at the stop (1R) */
  risk: number
  stopMode: 'atr' | 'pct'
  /** ATR multiple (atr) or percent of the entry (pct) */
  stopValue: number
  /** target as an R multiple; null = no target */
  targetR: number | null
  /** applied when a fresh ticket opens */
  auto?: boolean
}

export const QUICK_KEY = 'quick_trade_presets'
export const DEFAULT_PRESETS: QuickPreset[] = [
  { id: 'risk50', name: 'Risk $50', risk: 50, stopMode: 'atr', stopValue: 1.5, targetR: 2, auto: true },
]
/** Used when an ATR preset meets a ticker with too few saved bars. */
const FALLBACK_PCT = 5

let cache: QuickPreset[] | null = null
const listeners = new Set<(p: QuickPreset[]) => void>()

/** The saved presets (the default set until the server answers). */
export function useQuickPresets(): [QuickPreset[], (p: QuickPreset[]) => Promise<void>, boolean] {
  const [presets, setPresets] = useState<QuickPreset[]>(cache ?? DEFAULT_PRESETS)
  const [ready, setReady] = useState(cache != null)
  useEffect(() => {
    listeners.add(setPresets)
    if (cache == null)
      getSetting<QuickPreset[]>(QUICK_KEY)
        .then((r) => {
          cache = Array.isArray(r.value) && r.value.length ? r.value : DEFAULT_PRESETS
          listeners.forEach((l) => l(cache!))
        })
        .catch(() => {
          cache = DEFAULT_PRESETS
        })
        .finally(() => setReady(true))
    return () => {
      listeners.delete(setPresets)
    }
  }, [])
  const save = async (p: QuickPreset[]) => {
    cache = p
    listeners.forEach((l) => l(p))
    try {
      await putSetting(QUICK_KEY, p)
    } catch (e) {
      pushToast(`Preset not saved: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    }
  }
  return [presets, save, ready]
}

/** Stop and target for a preset from `entry`. */
export function presetLevels(p: QuickPreset, entry: number, atrVal: number | null, long: boolean) {
  const useAtr = p.stopMode === 'atr' && atrVal != null && atrVal > 0
  const dist = useAtr ? p.stopValue * atrVal! : entry * ((p.stopMode === 'pct' ? p.stopValue : FALLBACK_PCT) / 100)
  const sign = long ? 1 : -1
  return {
    stop: entry - sign * dist,
    target: p.targetR != null && p.targetR > 0 ? entry + sign * p.targetR * dist : null,
    dist,
    how:
      p.stopMode === 'atr'
        ? useAtr
          ? `${p.stopValue}×ATR (${atrVal!.toFixed(2)})`
          : `${FALLBACK_PCT}%: no saved ATR for this ticker`
        : `${p.stopValue}%`,
  }
}

export const presetSummary = (p: QuickPreset) =>
  `$${p.risk} · ${p.stopMode === 'atr' ? `${p.stopValue}×ATR` : `${p.stopValue}%`} stop${p.targetR ? ` · ${p.targetR}R` : ''}`

const newId = () => `q${Date.now().toString(36)}`

/** The ticket's Quick Trade row: preset chips, save-current, and an editor. */
export function QuickTradeBar({
  presets,
  onSave,
  applied,
  onApply,
  current,
  note,
}: {
  presets: QuickPreset[]
  onSave: (p: QuickPreset[]) => Promise<void>
  applied: string | null
  onApply: (p: QuickPreset) => void
  /** the ticket as it stands, turned into a preset by "Save Current" (null = not enough set) */
  current: Omit<QuickPreset, 'id' | 'name'> | null
  /** what the applied preset did (stop/target maths), shown under the chips */
  note?: string | null
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<QuickPreset[]>(presets)
  useEffect(() => {
    if (!editing) setDraft(presets)
  }, [presets, editing])

  const saveCurrent = () => {
    if (!current) return
    const p: QuickPreset = { ...current, id: newId(), name: `Risk $${current.risk}`, auto: false }
    void onSave([...presets, p])
    pushToast(`Saved preset "${p.name}"`, { tone: 'success' })
  }
  const set = (id: string, patch: Partial<QuickPreset>) =>
    setDraft((d) => d.map((p) => (p.id === id ? { ...p, ...patch } : patch.auto ? { ...p, auto: false } : p)))
  const done = () => {
    const clean = draft
      .filter((p) => p.name.trim() && p.risk > 0 && p.stopValue > 0)
      .map((p) => ({ ...p, name: p.name.trim(), targetR: p.targetR && p.targetR > 0 ? p.targetR : null }))
    void onSave(clean.length ? clean : DEFAULT_PRESETS)
    setEditing(false)
  }
  const inp = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none w-full min-w-0 rounded-md border border-edge bg-page px-1.5 py-1 text-[12px] tabular-nums text-ink'

  return (
    <div className="rounded-xl border border-hairline bg-page/30 p-2.5">
      <div className="flex items-center justify-between gap-2 pb-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
          <span className="text-brand">⚡</span> Quick Presets
        </span>
        <button
          type="button"
          onClick={() => (editing ? done() : setEditing(true))}
          className="cursor-pointer text-[11.5px] font-semibold text-brand hover:underline"
        >
          {editing ? 'Done' : 'Customize'}
        </button>
      </div>
      {!editing ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            {presets.map((p) => {
              const on = applied === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onApply(p)}
                  title={`${on && note ? `${note}\n\n` : ''}${presetSummary(p)}${p.auto ? '\nDefault: applied when a ticket opens' : ''}`}
                  className={`min-w-0 cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                    on ? 'border-brand/60 bg-brand/10 shadow-sm ring-1 ring-inset ring-brand/30' : 'border-edge bg-surface hover:border-brand/40'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className={`min-w-0 flex-1 truncate text-[12px] font-bold ${on ? 'text-brand' : 'text-ink'}`}>
                      {p.auto && <span className="mr-1 text-warn">★</span>}
                      {p.name}
                    </span>
                    {p.targetR != null && (
                      <span className={`shrink-0 rounded px-1.5 py-px text-[10px] font-bold tabular-nums ${on ? 'bg-brand/20 text-brand' : 'bg-page text-ink-muted'}`}>
                        {p.targetR.toFixed(1)} R:R
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-[10.5px] leading-snug text-ink-muted">
                    {p.stopMode === 'atr' ? `${p.stopValue}× ATR` : `${p.stopValue}%`} Stop{p.targetR ? ` · Target ${p.targetR}R` : ''}
                  </span>
                </button>
              )
            })}
            <button
              type="button"
              disabled={!current}
              onClick={saveCurrent}
              title={current ? 'Save this ticket\u2019s risk, stop distance and target as a preset' : 'Set a stop first'}
              className="cursor-pointer rounded-lg border border-dashed border-edge px-2.5 py-1.5 text-[11.5px] text-ink-muted hover:border-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              + Save Current
            </button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          {draft.map((p) => (
            <div key={p.id} className="space-y-1.5 rounded-md border border-hairline bg-surface p-2">
              <div className="flex items-center gap-1.5">
                <input value={p.name} onChange={(e) => set(p.id, { name: e.target.value })} className={inp} aria-label="Preset name" />
                <button
                  type="button"
                  onClick={() => set(p.id, { auto: !p.auto })}
                  title="Default: applied when a ticket opens"
                  className={`shrink-0 cursor-pointer rounded-md border px-1.5 py-1 text-[10.5px] font-semibold ${p.auto ? 'border-warn/50 text-warn' : 'border-edge text-ink-muted'}`}
                >
                  ★ Default
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((d) => d.filter((x) => x.id !== p.id))}
                  aria-label={`Delete ${p.name}`}
                  className="shrink-0 cursor-pointer rounded-md border border-edge px-1.5 py-1 text-[10.5px] text-down hover:border-down/50"
                >
                  ✕
                </button>
              </div>
              <div className="grid grid-cols-[1fr_1.8fr_1fr] gap-1.5">
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-ink-muted">Risk $ (1R)</span>
                  <input type="number" min="1" value={p.risk} onChange={(e) => set(p.id, { risk: Math.max(0, Number(e.target.value)) })} className={inp} />
                </label>
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-ink-muted">Stop</span>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={p.stopValue}
                      onChange={(e) => set(p.id, { stopValue: Math.max(0, Number(e.target.value)) })}
                      className={inp}
                    />
                    <select
                      value={p.stopMode}
                      onChange={(e) => set(p.id, { stopMode: e.target.value as 'atr' | 'pct' })}
                      className="w-[5rem] shrink-0 rounded-md border border-edge bg-page px-1 py-1 text-[12px] text-ink"
                      aria-label="Stop unit"
                    >
                      <option value="atr">×ATR</option>
                      <option value="pct">%</option>
                    </select>
                  </div>
                </label>
                <label className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wider text-ink-muted">Target R</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={p.targetR ?? ''}
                    placeholder="none"
                    onChange={(e) => set(p.id, { targetR: e.target.value === '' ? null : Number(e.target.value) })}
                    className={inp}
                  />
                </label>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setDraft((d) => [...d, { id: newId(), name: 'New Preset', risk: 100, stopMode: 'atr', stopValue: 1.5, targetR: 2 }])}
            className="w-full cursor-pointer rounded-md border border-dashed border-edge py-1 text-[11px] text-ink-muted hover:text-ink"
          >
            + Add Preset
          </button>
        </div>
      )}
    </div>
  )
}
