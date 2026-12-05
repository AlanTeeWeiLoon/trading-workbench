// The Profile's Key Metrics: the reader's own pick of figures, in their order,
// laid into the Profile's inset grid (lib/profileMetrics.ts holds the catalogue).
import { useState } from 'react'
import { getEarnings, getStockMetrics, getStockQuality } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { DEFAULT_METRICS, MAX_METRICS, METRICS, METRIC_GROUPS, metricDef, metricNumber, metricSource, metricValue, useProfileMetrics } from '../../lib/profileMetrics'
import type { Quote } from '../../types'
import { termForMetric } from '../../lib/terms'
import { Modal } from '../ui/Modal'
import { Tooltip } from '../ui/Tooltip'
// the same hover as the Key Metrics panel (what it is, How To Read, source)
import { MetricTip, readOf } from './KeyMetricsPanel'

/** The header row + one cell per chosen metric (grid children of the Profile inset). */
export function ProfileMetricCells({ q, code }: { q: Quote; code: string }) {
  const [ids, setIds] = useProfileMetrics()
  const [open, setOpen] = useState(false)
  const quality = usePolling(() => getStockQuality(code), 60_000, [code], { readyMs: 300_000, ready: (d) => !!d.q })
  const so = quality.data?.q ?? null
  const needsSo = ids.some((id) => metricDef(id)?.so)
  // moomoo's own figures fill whatever ValueSource hasn't captured
  const gaps = quality.data != null && ids.some((id) => {
    const m = metricDef(id)
    return !!m?.so && (so?.metrics[m.so]?.v == null || so?.metrics[m.so]?.v === '')
  })
  const moomoo = usePolling(() => (gaps ? getStockMetrics(code) : Promise.resolve(null)), 3_600_000, [code, gaps])
  const earnings = usePolling(() => (ids.includes('next_earn') ? getEarnings(code) : Promise.resolve(null)), 3_600_000, [code, ids.includes('next_earn')])
  const mm = { ...(moomoo.data ?? {}) }
  if (earnings.data?.next_date) mm['Next Earnings Date'] = { v: earnings.data.next_date, pct: false }
  const asOf = so ? new Date(so.captured_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null
  return (
    <>
      <div className="col-span-full -mb-1 flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">Key Metrics</span>
        {needsSo && !so && (
          <span className="truncate text-[10.5px] text-ink-muted">moomoo figures · open it on ValueSource for the rest</span>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="ml-auto shrink-0 rounded-md border border-hairline px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-edge hover:text-ink"
          title="Choose which metrics show here and in what order"
        >
          ⚙ Customize
        </button>
      </div>
      {ids.map((id) => {
        const m = metricDef(id)
        if (!m) return null
        const v = metricValue(m, q, so, mm)
        const from = metricSource(m, so, mm)
        const src = from === 'ValueSource' ? `ValueSource${asOf ? ` · ${asOf}` : ''}` : from === 'moomoo' ? 'moomoo' : 'no data yet'
        const n = metricNumber(m, q, so, mm)
        const read = n != null ? readOf(id, n) : null
        return (
          <div key={id} className="min-w-0">
            <Tooltip
              content={<MetricTip m={m} read={read} shown={v?.text ?? null} source={src} />}
              maxWidth="20rem"
              hoverOnly
              className="w-full min-w-0 flex-col"
            >
            {termForMetric(id) ? (
              <a
                href={`#/learn/terms/${termForMetric(id)!.key}`}
                className="line-clamp-2 block min-h-[2.5em] text-[11px] font-medium uppercase leading-tight tracking-wider text-ink-muted decoration-dotted underline-offset-2 hover:text-ink-2 hover:underline"
              >
                {m.short ?? m.label}
              </a>
            ) : (
              <p className="line-clamp-2 min-h-[2.5em] text-[11px] font-medium uppercase leading-tight tracking-wider text-ink-muted">{m.short ?? m.label}</p>
            )}
            <p className={`mt-0.5 truncate text-sm font-semibold tabular-nums ${v?.tone === 'up' ? 'text-up' : v?.tone === 'down' ? 'text-down' : v ? '' : 'text-ink-muted'}`}>
              {v?.text ?? '—'}
            </p>
            </Tooltip>
          </div>
        )
      })}
      <MetricsCustomizer open={open} onClose={() => setOpen(false)} ids={ids} onChange={setIds} />
    </>
  )
}

function MetricsCustomizer({ open, onClose, ids, onChange }: { open: boolean; onClose: () => void; ids: string[]; onChange: (ids: string[]) => void }) {
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= ids.length) return
    const next = [...ids]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const full = ids.length >= MAX_METRICS
  return (
    <Modal open={open} onClose={onClose} title="Customize Key Metrics" subtitle={`Pick up to ${MAX_METRICS} and set their order — saved for the PC and the phone.`} width="max-w-3xl">
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <section className="min-w-0">
          <div className="mb-2 flex items-center gap-2">
            <h4 className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">Showing ({ids.length})</h4>
            <button type="button" onClick={() => onChange(DEFAULT_METRICS)} className="ml-auto text-[11.5px] text-ink-muted hover:text-ink">
              Reset to Default
            </button>
          </div>
          <ol className="space-y-1">
            {ids.map((id, i) => {
              const m = metricDef(id)
              if (!m) return null
              return (
                <li key={id} className="flex items-center gap-1.5 rounded-lg border border-hairline bg-page/40 px-2 py-1.5">
                  <span className="w-5 text-right text-[11px] tabular-nums text-ink-muted">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{m.label}</span>
                  <span className="text-[10.5px] text-ink-muted">{m.group}</span>
                  <button type="button" aria-label={`Move ${m.label} up`} onClick={() => move(i, -1)} disabled={i === 0}
                    className="rounded px-1.5 text-ink-muted hover:bg-edge hover:text-ink disabled:opacity-30">↑</button>
                  <button type="button" aria-label={`Move ${m.label} down`} onClick={() => move(i, 1)} disabled={i === ids.length - 1}
                    className="rounded px-1.5 text-ink-muted hover:bg-edge hover:text-ink disabled:opacity-30">↓</button>
                  <button type="button" aria-label={`Remove ${m.label}`} onClick={() => onChange(ids.filter((x) => x !== id))}
                    className="rounded px-1.5 text-ink-muted hover:bg-down/10 hover:text-down">✕</button>
                </li>
              )
            })}
          </ol>
        </section>
        <section className="min-w-0">
          <h4 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-ink-2">Add {full && <span className="font-normal normal-case text-ink-muted">· the list is full</span>}</h4>
          <div className="space-y-3">
            {METRIC_GROUPS.map((g) => {
              const rows = METRICS.filter((m) => m.group === g)
              return (
                <div key={g}>
                  <p className="mb-1 text-[11px] font-medium text-ink-muted">{g}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {rows.map((m) => {
                      const on = ids.includes(m.id)
                      return (
                        <button
                          key={m.id}
                          type="button"
                          title={`${m.desc}\nSource: ${m.quote ? 'moomoo' : 'ValueSource'}`}
                          disabled={!on && full}
                          onClick={() => onChange(on ? ids.filter((x) => x !== m.id) : [...ids, m.id])}
                          className={`rounded-full border px-2.5 py-1 text-[12px] transition disabled:opacity-40 ${
                            on ? 'border-brand/60 bg-brand/15 font-semibold text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
                          }`}
                        >
                          {on ? '✓ ' : '+ '}
                          {m.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </Modal>
  )
}
