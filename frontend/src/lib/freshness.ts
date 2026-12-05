// Shared "is this record recent?" helpers so every module flags NEW updates the
// same way. Time-based (stateless) — a record is NEW while it's within the
// window, then quietly ages out. Handles the app's three timestamp shapes:
// 'YYYY-MM-DD', 'YYYY-MM-DD HH:MM:SS' and ISO 8601.

/** Default freshness window for a NEW badge (hours). */
export const NEW_WINDOW_HOURS = 24

function parse(ts: string): number {
  const s = ts.length === 10 ? `${ts}T00:00:00` : ts.replace(' ', 'T')
  return Date.parse(s)
}

/** True when a DATE-only value falls within the last `days` calendar days
 *  (days=1 ⇒ today or yesterday). Use for daily records dated 'YYYY-MM-DD'
 *  (consensus latest_date, insight/discord published dates). */
export function isFreshDate(date: string | null | undefined, days = 1): boolean {
  if (!date) return false
  const t = parse(date.slice(0, 10))
  if (Number.isNaN(t)) return false
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return t >= startOfToday.getTime() - days * 86_400_000
}

/** How long ago, in words — "today" / "yesterday" / "6d ago" / "3mo ago".
 *  Counted in DAYS, not hours: the things it labels (an alert you set, a note
 *  you wrote) are days-to-years old, and "1392h ago" is not a number anyone
 *  reads. Returns null for a missing or unparseable timestamp, and for one in
 *  the future — the caller then shows nothing rather than "in 3 days". */
export function ago(ts: string | null | undefined): string | null {
  if (!ts) return null
  const t = parse(ts)
  if (Number.isNaN(t)) return null
  const days = Math.floor((Date.now() - t) / 86_400_000)
  if (days < 0) return null
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days}d ago`
  if (days < 365) return `${Math.round(days / 30)}mo ago`
  const years = days / 365
  return `${years < 2 ? years.toFixed(1) : Math.round(years)}y ago`
}

/** The value at the given percentile of `nums` (0–1). Used to pick a "HOT"
 *  cutoff relative to the current set rather than a hard-coded number. */
export function percentile(nums: number[], p: number): number {
  if (nums.length === 0) return 0
  const sorted = [...nums].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[idx]
}
