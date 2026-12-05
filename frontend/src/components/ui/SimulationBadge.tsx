import type { Health } from '../../types'

/** Firewall layer 6: surfaces the backend's validated ORDER environment.
 *  The backend refuses to start unless orders are pinned to SIMULATE, so the
 *  red state should be unreachable — belt and braces. The live account, when
 *  attached, is read-only (shown as a separate chip in the header). */
export function SimulationBadge({
  health,
  error,
}: {
  health: Health | null
  error: string | null
}) {
  if (!health && !error) {
    // First health check still in flight — don't claim the backend is down.
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-edge px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-muted" />
        Connecting…
      </span>
    )
  }
  if (error || !health) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-edge px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" />
        Backend Offline
      </span>
    )
  }
  if (health.trd_env !== 'SIMULATE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-down px-2.5 py-0.5 text-[12px] font-bold uppercase tracking-wide text-white">
        <span className="h-1.5 w-1.5 rounded-full bg-white" />
        Halted — Orders Not Pinned to Simulation
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-warn px-2.5 py-0.5 text-[12px] font-bold uppercase tracking-wide text-black">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-black" />
      Simulation / Paper Only
    </span>
  )
}
