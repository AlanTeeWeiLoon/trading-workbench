// The one-Bounce-at-a-time switch: three on/off rows, turning one on turns the
// others off. Shared by the Strategies page (Bounce family header) and
// Preferences → Strategies, so both always show and set the same thing.
import { useState } from 'react'
import { BOUNCE_VARIANTS, useStrategyToggles } from '../../lib/strategyToggle'
import { pushToast } from '../../lib/toast'

export function BounceSwitch({ compact = false }: { compact?: boolean }) {
  const { active, setActive } = useStrategyToggles()
  const [busy, setBusy] = useState<string | null>(null)

  const flip = async (id: string, on: boolean) => {
    setBusy(id)
    try {
      await setActive(on ? id : null)
      const v = BOUNCE_VARIANTS.find((x) => x.id === id)!
      pushToast(on ? `${v.label} is on. The other Bounce strategies are off.` : 'All Bounce strategies are off.', { tone: 'info' })
    } catch (e) {
      pushToast(`Couldn't change it: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={compact ? 'flex flex-wrap gap-2' : 'space-y-2'} role="group" aria-label="Bounce strategy: one at a time">
      {BOUNCE_VARIANTS.map((v) => {
        const on = active === v.id
        return (
          <div
            key={v.id}
            className={`flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2 transition-colors ${
              on ? 'border-up/50 bg-up/5' : 'border-hairline bg-page/40'
            } ${compact ? 'flex-1 basis-56' : ''}`}
          >
            <span className="min-w-0 flex-1">
              <span className={`block text-[13px] font-semibold ${on ? 'text-ink' : 'text-ink-2'}`}>{v.label}</span>
              {!compact && <span className="block text-xs text-ink-muted">{v.blurb}</span>}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={`${v.label} ${on ? 'on' : 'off'}`}
              disabled={busy !== null}
              onClick={() => void flip(v.id, !on)}
              title={on ? 'Turn it off (no Bounce strategy will run)' : 'Turn it on (the other Bounce strategies turn off)'}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors disabled:opacity-60 ${
                on ? 'border-up/60 bg-up' : 'border-edge bg-page'
              }`}
            >
              <span
                className={`absolute left-0 top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${
                  on ? 'translate-x-[22px]' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        )
      })}
    </div>
  )
}
