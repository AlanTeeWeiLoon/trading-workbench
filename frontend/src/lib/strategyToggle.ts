// Which strategies are switched ON — the frontend's one place to ask.
//
// Only ONE Bounce variant may be on at a time (default Bounce Aggressive), or
// none. The backend already leaves switched-off variants out of every list it
// returns (setups, tracked rows, boards, scans); this hook covers what the
// frontend lists by itself (strategy pickers, filter chips, family id lists)
// and the switch UI (Strategies page + Preferences).
//
//   const { isOn, active } = useStrategyToggles()
//   TRACKABLE_STRATEGIES.filter((s) => isOn(s.id))
//
// Flipping the switch saves it, then runs Refresh All so every mounted page
// re-reads with the new set. Mirror of backend services/strategy_toggle.py.
import { useEffect, useState } from 'react'
import { getStrategyToggles, putStrategyToggles } from '../api/client'
import { requestRefreshAll } from './refreshAll'

/** The Bounce family in toggle order (labels match the backend). */
export const BOUNCE_VARIANTS: { id: string; label: string; blurb: string }[] = [
  { id: 'bounce_aggressive', label: 'Bounce Aggressive', blurb: 'Enters at the confirmation close. The measured best of the three.' },
  { id: 'bounce_basic', label: 'Bounce Basic', blurb: 'No trend filter: any EMA bounce, buy-stop entry.' },
  { id: 'bounce', label: 'Bounce Strategy', blurb: 'The strict original: needs the EMA 18>50>100>200 stack.' },
]
export const BOUNCE_IDS = BOUNCE_VARIANTS.map((v) => v.id)
export const DEFAULT_BOUNCE = 'bounce_aggressive'

// One shared copy for every component (no per-component fetch).
let active: string | null = DEFAULT_BOUNCE
let loaded: Promise<void> | null = null
const subs = new Set<(v: string | null) => void>()
const emit = () => subs.forEach((f) => f(active))

function load(): Promise<void> {
  loaded ??= getStrategyToggles()
    .then((t) => {
      active = t.bounce_active
      emit()
    })
    .catch(() => {
      loaded = null // offline: keep the default, try again next mount
    })
  return loaded
}

/** Pure check, for code outside React: is this strategy switched on? */
export function strategyOn(id: string | null | undefined, cur: string | null = active): boolean {
  return !id || !BOUNCE_IDS.includes(id) || id === cur
}

/** Turn one Bounce variant on (the others go off), or null = all off. */
export async function setActiveBounce(id: string | null): Promise<void> {
  const t = await putStrategyToggles(id)
  active = t.bounce_active
  emit()
  requestRefreshAll()
}

export function useStrategyToggles() {
  const [cur, setCur] = useState<string | null>(active)
  useEffect(() => {
    subs.add(setCur)
    void load()
    setCur(active)
    return () => {
      subs.delete(setCur)
    }
  }, [])
  return {
    /** the one Bounce variant on, or null */
    active: cur,
    isOn: (id: string | null | undefined) => strategyOn(id, cur),
    /** ids minus the switched-off ones, order kept */
    onlyOn: <T extends string>(ids: readonly T[]) => ids.filter((i) => strategyOn(i, cur)),
    setActive: setActiveBounce,
  }
}
