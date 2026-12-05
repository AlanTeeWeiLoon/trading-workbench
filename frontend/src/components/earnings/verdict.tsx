import type { EarningsVerdict } from '../../types'

// Shared verdict styling for the board chips and the detail drawer, so a
// "double beat" reads the same everywhere.
export const VERDICT_META: Record<
  EarningsVerdict,
  { label: string; short: string; cls: string; dot: string }
> = {
  double_beat: { label: 'Double beat', short: '2× beat', cls: 'border-up/50 bg-up/15 text-up', dot: 'bg-up' },
  beat: { label: 'Beat', short: 'Beat', cls: 'border-up/50 bg-up/15 text-up', dot: 'bg-up' },
  single_beat: { label: 'Beat + miss', short: 'Mixed', cls: 'border-warn/50 bg-warn/15 text-warn', dot: 'bg-warn' },
  double_miss: { label: 'Double miss', short: '2× miss', cls: 'border-down/50 bg-down/15 text-down', dot: 'bg-down' },
  miss: { label: 'Miss', short: 'Miss', cls: 'border-down/50 bg-down/15 text-down', dot: 'bg-down' },
  reported: { label: 'Reported', short: 'Reported', cls: 'border-hairline bg-page text-ink-2', dot: 'bg-ink-muted' },
  pending: { label: 'Upcoming', short: 'Upcoming', cls: 'border-hairline bg-page text-ink-muted', dot: 'bg-ink-muted' },
}

/** Percent from a FRACTION (0.117 → "+11.7%"). */
export const pctFrac = (v: number | null | undefined, digits = 1) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`

/** A surprise % is only meaningful when the estimate isn't near zero — a −$0.67
 *  vs a +$0.04 estimate is a real miss, but "−1845%" is noise. Returns the
 *  fraction when it's worth showing, else null (the beat/miss dots carry it). */
export const saneSurprise = (
  surprise: number | null | undefined,
  estimate: number | null | undefined,
): number | null => {
  if (surprise == null || estimate == null) return null
  if (Math.abs(estimate) < 0.1) return null
  if (Math.abs(surprise) > 3) return null
  return surprise
}

/** Percent from an ALREADY-percent number (12.07 → "+12.1%"), e.g. moomoo YoY. */
export const pctRaw = (v: number | null | undefined, digits = 1) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`

/** Two dots — EPS then revenue — green beat / red miss / grey unknown. */
export function BeatDots({ eps, rev }: { eps: boolean | null; rev: boolean | null }) {
  const dot = (b: boolean | null) => (b == null ? 'bg-edge' : b ? 'bg-up' : 'bg-down')
  return (
    <span className="inline-flex items-center gap-0.5" title="EPS · Revenue">
      <span className={`h-2 w-2 rounded-full ${dot(eps)}`} />
      <span className={`h-2 w-2 rounded-full ${dot(rev)}`} />
    </span>
  )
}
