import { useState } from 'react'
import { applyUpdate, lastSynced, useBackendUp, useOnline, useUpdateReady } from '../../lib/pwa'
import { isPricePath, savedLabel, useSavedAt } from '../../lib/savedReads'

/** How long ago, in words — "just now" / "12m ago" / "3h ago" / "2d ago". */
function ago(ts: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.round(hrs / 24)}d ago`
}

/** Three one-line states that only ever appear when they matter:
 *
 *  - SERVER UNREACHABLE (the PC asleep/off, or serve.ps1 stopped): the common
 *    case on the phone, and distinct from being offline — the phone still has
 *    perfectly good internet, so navigator.onLine stays true and can't detect
 *    this. It's reported by the API client when a request fails at the network
 *    level, and cleared by the health probe in lib/pwa.ts once the backend
 *    answers again. It says "server" rather than "PC" because this band is
 *    app-wide: it renders on the desktop too, where the PC is the machine
 *    you're sitting at and the phone wording reads as nonsense.
 *  - OFFLINE: the phone itself has no connection.
 *  Both date the cached reading material, so a stale Insight page is never
 *  mistaken for a live one. Live figures — prices, positions, P&L — aren't
 *  cached at all, so they show as unavailable rather than wrong.
 *  - UPDATE READY: a new build is waiting behind the service worker; without
 *    this you'd keep running the old code and wonder why a fix didn't land. */
export function OfflineBanner() {
  const online = useOnline()
  const backendUp = useBackendUp()
  const updateReady = useUpdateReady()
  const [updating, setUpdating] = useState(false)
  const synced = lastSynced()
  const priceAt = useSavedAt(isPricePath)

  // Offline beats the update prompt: updating needs the PC anyway, and the
  // reader must know the page is showing saved copies.
  if (updateReady && online && backendUp) {
    return (
      <div className="flex items-center justify-center gap-3 bg-[#a78bfa] px-4 py-1.5 text-[12px] font-semibold text-black">
        <span>A new version is ready.</span>
        <button
          type="button"
          onClick={() => {
            setUpdating(true)
            void applyUpdate()
          }}
          disabled={updating}
          className="cursor-pointer rounded-full bg-black/80 px-2.5 py-0.5 text-[11px] font-bold text-white disabled:cursor-wait disabled:opacity-80"
        >
          {updating ? 'Updating…' : 'Reload'}
        </button>
      </div>
    )
  }

  if (online && backendUp) return null

  return (
    <div className="bg-warn px-4 py-1.5 text-center text-[12px] font-semibold text-black">
      {online
        ? "Can't reach the server — showing saved content"
        : 'Offline — showing saved content'}
      {synced ? ` · last synced ${ago(synced)}` : ''}
      <span className="font-normal">
        {priceAt !== undefined ? ` · prices shown are ${savedLabel(priceAt).replace('Saved', 'saved').replace(' · not live', '')}, not live` : ' · live prices unavailable'} · edits paused
      </span>
    </div>
  )
}
