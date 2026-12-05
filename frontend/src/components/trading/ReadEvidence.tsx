import { getSignalEvidence } from '../../api/client'
import { usePersistentState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import type { EvidenceRead } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { ExpandIcon } from '../ui/Disclosure'

/* Read Evidence (Signal Summary phase 3): does a supporting read change how
 * setups turn out? Every live setup the app sees is logged once with its reads
 * (indicator vote, fair value, channel calls, days to earnings) and scored from
 * the cached bars. A read is promoted into the verdict only once BOTH its sides
 * have enough scored setups and the gap in average R is clear. */

const STATUS: Record<EvidenceRead['status'], { label: string; cls: string }> = {
  collecting: { label: 'Collecting', cls: 'border-edge text-ink-muted' },
  helps: { label: 'Helps · In Verdict', cls: 'border-up/50 text-up' },
  no_effect: { label: 'No Effect', cls: 'border-edge text-ink-2' },
  backwards: { label: 'Backwards', cls: 'border-down/50 text-down' },
}

const r = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}R`)

function ReadCard({ x, minN }: { x: EvidenceRead; minN: number }) {
  const s = STATUS[x.status]
  return (
    <div className="rounded-xl border border-hairline bg-surface p-3">
      <div className="mb-2 flex items-center gap-2">
        <p className="text-[13px] font-semibold text-ink">{x.label}</p>
        <span className={`ml-auto rounded-full border px-1.5 py-px text-[10px] font-semibold ${s.cls}`} title={x.note}>
          {s.label}
        </span>
      </div>
      <table className="w-full text-[12px] tabular-nums">
        <tbody>
          {x.buckets.map((b) => (
            <tr key={b.key} className="border-t border-hairline/60">
              <td className="py-1 pr-2 text-ink-2">{b.label}</td>
              <td className="py-1 text-right text-ink-muted">
                {b.n}
                {b.key !== 'mid' && b.n < minN && <span className="text-ink-muted/60">/{minN}</span>}
              </td>
              <td className="py-1 pl-2 text-right font-semibold text-ink" title={b.ci != null ? `±${b.ci.toFixed(2)}R (95%)` : undefined}>
                {r(b.avg_r)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ReadEvidencePanel() {
  const [open, setOpen] = usePersistentState('signals.evidence.open', false)
  const res = usePolling(getSignalEvidence, 1_800_000)
  const d = res.data
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="group flex cursor-pointer items-center gap-1.5 uppercase hover:text-ink-2"
          >
            Read Evidence
            <ExpandIcon open={open} size="sm" />
          </button>
          <InfoTip
            maxWidth="24rem"
            content={`Every live setup the app sees is logged once with its supporting reads, then scored from the daily bars (target, stop or timeout, in R). A read only starts to change the Signal Summary verdict once both of its sides have ${d?.min_n ?? 30} scored setups and the gap in average R is clear at 95%. Until then it stays Background.`}
          />
        </h3>
        {d && (
          <span className="text-[11px] text-ink-muted">
            {d.total} setups logged{d.since ? ` since ${d.since}` : ''} · {d.scored} scored · {d.open} open
          </span>
        )}
      </div>
      {!open ? null : d === null && !res.error ? (
        <SkeletonBar className="h-28 w-full" />
      ) : !d ? (
        <p className="text-sm text-ink-muted">Read Evidence unavailable: {res.error}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {d.reads.map((x) => (
            <ReadCard key={x.read} x={x} minN={d.min_n} />
          ))}
        </div>
      )}
    </section>
  )
}
