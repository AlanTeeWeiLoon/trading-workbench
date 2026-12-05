import { savedLabel, useSavedAt } from '../../lib/savedReads'

/** Amber "Saved 4:05 PM · not live" chip, shown only while the reads it
 *  watches were answered from the phone's saved copy (PC unreachable). */
export function SavedStamp({ match, className = '' }: { match: (path: string) => boolean; className?: string }) {
  const at = useSavedAt(match)
  if (at === undefined) return null
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-warn/50 bg-warn/10 px-2 py-0.5 text-[11px] font-semibold text-warn ${className}`}
      title="The PC can't be reached, so these figures are the copy saved on this phone the last time you viewed them. Prices, positions and charts may have moved since."
    >
      ⏱ {savedLabel(at)}
    </span>
  )
}
