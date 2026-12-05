import { useEffect, useState } from 'react'
import { getBuyZoneReport } from '../../api/client'
import { displayCode } from '../../lib/format'
import type { Account, BuyZoneReport, BuyZoneStat } from '../../types'
import { TickerLink } from '../ui/TickerLink'
import { VERDICT_META, VerdictPill } from './QmiCard'

/* Measuring the Buy Zone (backend buyzone_service): every verdict change is a
 * logged call, then followed 1 / 3 / 6 months against SPY from the cached bars.
 * Information only until Buy Zone measurably beats the other verdicts. */

const STATUS: Record<BuyZoneReport['status'], { label: string; color: string }> = {
  collecting: { label: 'Collecting', color: '#898781' },
  helps: { label: 'Has An Edge', color: '#22c55e' },
  no_effect: { label: 'No Edge Yet', color: '#fab219' },
  backwards: { label: 'Works Backwards', color: '#d03b3b' },
}

const pct = (v: number | null | undefined) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`)
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v >= 0 ? 'text-up' : 'text-down')

function Cell({ s }: { s: BuyZoneStat }) {
  if (!s.n) return <span className="text-ink-muted">—</span>
  return (
    <span className="tabular-nums" title={`${s.n} scored · beat SPY ${Math.round((s.beat_rate ?? 0) * 100)}%${s.ci != null ? ` · ±${s.ci}` : ''}`}>
      <span className={tone(s.avg)}>{pct(s.avg)}</span>
      <span className="ml-1 text-[10px] text-ink-muted">{s.n}</span>
    </span>
  )
}

export function BuyZoneRecord({ account }: { account: Account }) {
  const [rep, setRep] = useState<BuyZoneReport | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    getBuyZoneReport().then(setRep).catch((e: Error) => setErr(e.message))
  }, [])
  if (err) return null
  if (!rep || rep.total === 0) return null
  const st = STATUS[rep.status]
  return (
    <section className="space-y-3 rounded-xl border border-hairline bg-surface p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-semibold text-ink">Buy Zone Record</h3>
        <span
          className="rounded-full border px-2 py-px text-[10.5px] font-semibold"
          style={{ color: st.color, borderColor: `${st.color}55`, background: `${st.color}14` }}
        >
          {st.label}
        </span>
        <span className="ml-auto text-[11px] text-ink-muted">
          {rep.total} calls since {rep.since} · {rep.done} complete
        </span>
      </header>
      <p className="text-[12px] leading-relaxed text-ink-muted">
        Each time a verdict changes it's logged with that day's price, then followed for 1, 3 and 6 months against{' '}
        {displayCode(rep.benchmark)}: the table shows the average return minus SPY's over the same days (small number =
        calls scored). {rep.note}
      </p>

      {/* average return after the call, minus SPY over the same days */}
      <div className="overflow-hidden rounded-lg border border-hairline text-[12px]">
        <div className="grid grid-cols-[minmax(0,1.7fr)_repeat(4,minmax(0,1fr))] gap-2 border-b border-hairline bg-page/40 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          <span>Verdict</span>
          <span className="text-right">Calls</span>
          <span className="text-right">1M</span>
          <span className="text-right">3M</span>
          <span className="text-right">6M</span>
        </div>
        {rep.groups.map((g) => (
          <div
            key={g.verdict}
            className="grid grid-cols-[minmax(0,1.7fr)_repeat(4,minmax(0,1fr))] items-center gap-2 border-b border-hairline px-3 py-2 last:border-0"
          >
            <span className="min-w-0 whitespace-nowrap">
              <VerdictPill v={g.verdict} small />
            </span>
            <span className="text-right tabular-nums text-ink-2">{g.calls}</span>
            <span className="text-right"><Cell s={g.horizons['1m'].excess} /></span>
            <span className="text-right"><Cell s={g.horizons['3m'].excess} /></span>
            <span className="text-right"><Cell s={g.horizons['6m'].excess} /></span>
          </div>
        ))}
      </div>

      {rep.buy_zone_calls.length > 0 && (
        <div>
          <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: VERDICT_META.buy_zone.color }}>
            Buy Zone Calls So Far
          </p>
          <ul className="divide-y divide-hairline rounded-lg border border-hairline">
            {rep.buy_zone_calls.map((c) => (
              <li key={`${c.code}-${c.logged_on}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[12px]">
                <TickerLink code={c.code} account={account} className="font-semibold text-ink">
                  {displayCode(c.code)}
                </TickerLink>
                <span className="text-ink-muted">
                  {c.logged_on}
                  {c.price != null ? ` · $${c.price.toFixed(2)}` : ''}
                  {c.value_gap != null ? ` · ${pct(c.value_gap)} vs value` : ''}
                </span>
                <span className="ml-auto tabular-nums">
                  {c.ret_now == null ? (
                    <span className="text-ink-muted">Waiting for the first close</span>
                  ) : (
                    <>
                      <span className={tone(c.ret_now)}>{pct(c.ret_now)}</span>
                      <span className="text-ink-muted"> · vs SPY </span>
                      <span className={tone(c.excess_now)}>{pct(c.excess_now)}</span>
                      <span className="text-ink-muted"> · {c.bars}d</span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
