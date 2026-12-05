import { useEffect, useRef, useState } from 'react'
import { setQmiMoat } from '../../api/client'
import type { QmiResult, QmiStatus, QmiStep, QmiVerdict } from '../../types'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

/* The QMI 7-step result, laid out like the course author's slide: Is it a Great
 * Business (1-5)? A Great Price (6)? A Great Point of Entry (7)? Each step
 * opens to its checks, with the numbers and the course rule. */

export const STATUS_META: Record<QmiStatus, { icon: string; label: string; text: string; dot: string }> = {
  pass: { icon: '✓', label: 'Pass', text: 'text-up', dot: '#22c55e' },
  fail: { icon: '✗', label: 'Fail', text: 'text-down', dot: '#d03b3b' },
  na: { icon: '–', label: 'N/A', text: 'text-ink-muted', dot: '#4a4a46' },
  nodata: { icon: '?', label: 'No Data', text: 'text-ink-muted', dot: '#6b6b66' },
  manual: { icon: '!', label: 'Check Yourself', text: 'text-warn', dot: '#fab219' },
}

export const VERDICT_META: Record<QmiVerdict, { label: string; color: string; rank: number }> = {
  buy_zone: { label: 'Buy Zone', color: '#22c55e', rank: 0 },
  great_price: { label: 'Great Price', color: '#46b3a3', rank: 1 },
  watchlist: { label: 'Watchlist', color: '#fab219', rank: 2 },
  incomplete: { label: 'Incomplete', color: '#898781', rank: 3 },
  not_great: { label: 'Not Great Yet', color: '#d03b3b', rank: 4 },
}

export function VerdictPill({ v, small }: { v: QmiVerdict; small?: boolean }) {
  const m = VERDICT_META[v]
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border font-semibold ${small ? 'px-2 py-px text-[10.5px]' : 'px-2.5 py-0.5 text-[12px]'}`}
      style={{ color: m.color, borderColor: `${m.color}55`, background: `${m.color}14` }}
    >
      {m.label}
    </span>
  )
}

/** The seven dots, grouped 5 · 1 · 1 like the slide. */
export function StepDots({ steps }: { steps: QmiStep[] }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label="QMI steps">
      {steps.map((s, i) => (
        <span key={s.n} className="inline-flex items-center">
          {(i === 5 || i === 6) && <span className="mx-0.5 h-3 w-px bg-edge" />}
          <span
            title={`Step ${s.n}: ${s.title} · ${STATUS_META[s.status].label}`}
            className="flex h-[18px] w-[18px] items-center justify-center rounded-full text-[9.5px] font-bold text-[#0d0d0d]"
            style={{ background: STATUS_META[s.status].dot, color: s.status === 'na' || s.status === 'nodata' ? '#c3c2b7' : '#0d0d0d' }}
          >
            {s.n}
          </span>
        </span>
      ))}
    </span>
  )
}

type SeriesKey = 'revenue' | 'net_income' | 'ocf'
const SERIES: { key: SeriesKey; label: string }[] = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'net_income', label: 'Net Income' },
  { key: 'ocf', label: 'Operating Cash Flow' },
]
/** Which chart a Step 1 check is about (margins read off revenue). */
function seriesFor(label: string): SeriesKey {
  const l = label.toLowerCase()
  if (l.includes('cash flow')) return 'ocf'
  if (l.includes('income') || l.includes('profit') || l.includes('earning')) return 'net_income'
  return 'revenue'
}
const big = (v: number) => {
  const a = Math.abs(v)
  const s = a >= 1e12 ? `${(a / 1e12).toFixed(1)}T` : a >= 1e9 ? `${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(0)}M` : a.toFixed(0)
  return `${v < 0 ? '−' : ''}${s}`
}

/** One fiscal series as a labelled bar chart (the latest year lit). */
function SeriesChart({ years, values }: { years: string[]; values: (number | null)[] }) {
  const v = values.map((x) => x ?? 0)
  const max = Math.max(...v.map(Math.abs), 1)
  const first = values.find((x) => x != null)
  const last = [...values].reverse().find((x) => x != null)
  return (
    <div className="min-w-0">
      <div className="flex h-28 items-end gap-1">
        {v.map((x, i) => (
          <div key={i} className="group/bar flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={`${String(years[i] ?? '').replace('/', ' ')}: ${values[i] == null ? 'no data' : big(x)}`}>
            <span
              className="w-full rounded-t-[3px] transition-[height] duration-500 group-hover/bar:brightness-125"
              style={{
                height: `${Math.max(3, (Math.abs(x) / max) * 100)}%`,
                background: x < 0 ? '#d03b3b' : i === v.length - 1 ? '#7cc0ff' : '#2a62b8',
                opacity: values[i] == null ? 0.25 : 1,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-[9.5px] tabular-nums text-ink-muted">
        {years.map((y, i) => (
          <span key={i} className="min-w-0 flex-1 truncate text-center">
            {/* years come as '2016/FY' */}
            {i % 2 === (years.length - 1) % 2 ? `'${(String(y).match(/\d{4}/)?.[0] ?? String(y)).slice(-2)}` : ''}
          </span>
        ))}
      </div>
      {first != null && last != null && (
        <p className="mt-1 text-[11px] tabular-nums text-ink-muted">
          {big(first)} → <b className="text-ink">{big(last)}</b> over {years.length} years
        </p>
      )}
    </div>
  )
}

/** Step 1 laid out left / right: the checks, and one chart at a time that
 *  rotates through revenue → net income → cash flow. Clicking a check shows
 *  its chart (and pauses the rotation a while); hovering pauses it too. */
function GrowthStep({ s, r }: { s: QmiStep; r: QmiResult }) {
  const [at, setAt] = useState(0)
  const [hold, setHold] = useState(false)
  const pausedUntil = useRef(0)
  useEffect(() => {
    if (hold || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = window.setInterval(() => {
      if (Date.now() < pausedUntil.current) return
      setAt((i) => (i + 1) % SERIES.length)
    }, 4500)
    return () => window.clearInterval(t)
  }, [hold])
  const go = (i: number) => {
    setAt(i)
    pausedUntil.current = Date.now() + 15_000
  }
  const cur = SERIES[at]
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <ul className="order-2 space-y-1 md:order-1">
        {s.checks.map((c, i) => {
          const cm = STATUS_META[c.status]
          const k = seriesFor(c.label)
          const lit = k === cur.key
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => go(SERIES.findIndex((x) => x.key === k))}
                className={`flex w-full cursor-pointer gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors ${lit ? 'bg-edge/40' : 'hover:bg-edge/20'}`}
                title={`Show the ${SERIES.find((x) => x.key === k)?.label} chart`}
              >
                <span className={`mt-px w-3.5 shrink-0 text-center font-bold ${cm.text}`}>{cm.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="text-ink-2">{c.label}</span>
                  <span className="text-ink-muted"> · </span>
                  <span className="break-words text-ink">{c.value}</span>
                  <span className="block text-[10.5px] text-ink-muted">Rule: {c.rule}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <div
        className="order-1 min-w-0 rounded-lg border border-hairline bg-surface/60 p-3 md:order-2 md:self-start"
        onMouseEnter={() => setHold(true)}
        onMouseLeave={() => setHold(false)}
      >
        <div className="mb-2 flex items-center gap-2">
          <p className="text-[12px] font-semibold text-ink">{cur.label}</p>
          <div className="ml-auto flex gap-1.5" role="tablist" aria-label="Chart">
            {SERIES.map((x, i) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={i === at}
                aria-label={x.label}
                title={x.label}
                onClick={() => go(i)}
                className={`h-1.5 cursor-pointer rounded-full transition-all ${i === at ? 'w-5 bg-[#7cc0ff]' : 'w-1.5 bg-edge hover:bg-ink-muted'}`}
              />
            ))}
          </div>
        </div>
        <div key={cur.key} className="ui-fade">
          <SeriesChart years={r.years} values={r.series[cur.key]} />
        </div>
      </div>
    </div>
  )
}

function MoatPicker({ r, onChange }: { r: QmiResult; onChange: (r: QmiResult) => void }) {
  const [busy, setBusy] = useState(false)
  const set = (m: string | null) => {
    setBusy(true)
    setQmiMoat(r.code, m)
      .then(onChange)
      .catch(() => {})
      .finally(() => setBusy(false))
  }
  const cur = r.moat_override ?? null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="text-ink-muted">Your moat rating:</span>
      {[null, 'wide', 'narrow', 'none'].map((m) => (
        <button
          key={m ?? 'auto'}
          type="button"
          disabled={busy}
          onClick={() => set(m)}
          className={`rounded-full border px-2 py-0.5 transition ${
            cur === m ? 'border-[#46b3a3] bg-[#46b3a3]/15 text-ink' : 'border-edge text-ink-2 hover:border-ink-muted'
          }`}
        >
          {m == null ? 'Auto' : m === 'none' ? 'No Moat' : `${m[0].toUpperCase()}${m.slice(1)}`}
        </button>
      ))}
    </div>
  )
}

function StepRow({ s, r, onChange }: { s: QmiStep; r: QmiResult; onChange?: (r: QmiResult) => void }) {
  const [open, setOpen] = useState(s.status === 'fail' || s.status === 'manual')
  const m = STATUS_META[s.status]
  return (
    <div className="rounded-lg border border-hairline bg-page/40">
      <button type="button" onClick={() => setOpen((o) => !o)} className="group flex w-full items-center gap-2.5 px-2.5 py-2 text-left sm:gap-3 sm:px-3 sm:py-2.5" aria-expanded={open}>
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
          style={{ background: `${m.dot}22`, color: m.dot, boxShadow: `inset 0 0 0 1.5px ${m.dot}88` }}
        >
          {s.n}
        </span>
        <span className="min-w-0 flex-1 text-[12.5px] font-medium leading-snug text-ink sm:text-[13px]">{s.title}</span>
        <span className={`shrink-0 text-[11.5px] font-semibold ${m.text}`}>
          {m.icon} {m.label}
        </span>
        <ExpandIcon open={open} size="sm" />
      </button>
      <Collapse open={open}>
        <div className="border-t border-hairline px-3 pb-3 pt-2">
          {s.n === 1 && r.years.length > 0 ? (
            <GrowthStep s={s} r={r} />
          ) : (
          <ul className="space-y-1.5">
            {s.checks.map((c, i) => {
              const cm = STATUS_META[c.status]
              return (
                <li key={i} className="flex gap-2 text-[12px]">
                  <span className={`mt-px w-3.5 shrink-0 text-center font-bold ${cm.text}`}>{cm.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="text-ink-2">{c.label}</span>
                    <span className="text-ink-muted"> · </span>
                    <span className="break-words text-ink">{c.value}</span>
                    <span className="block text-[10.5px] text-ink-muted">Rule: {c.rule}</span>
                  </span>
                </li>
              )
            })}
          </ul>
          )}
          {s.n === 3 && onChange && <MoatPicker r={r} onChange={onChange} />}
        </div>
</Collapse>
    </div>
  )
}

const GROUPS: { key: QmiStep['group']; title: string }[] = [
  { key: 'business', title: 'Is It a Great Business?' },
  { key: 'price', title: 'Is It a Great Price?' },
  { key: 'entry', title: 'Is It a Great Point of Entry?' },
]

export function QmiCard({ r, onChange }: { r: QmiResult; onChange?: (r: QmiResult) => void }) {
  return (
    <div className="space-y-4 rounded-xl border border-hairline bg-surface p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <VerdictPill v={r.verdict} />
        {/* phones: pill + dots on one row, the headline on its own below */}
        <p className="order-last min-w-0 basis-full text-[13px] text-ink-2 sm:order-none sm:basis-0 sm:flex-1">{r.headline}</p>
        <span className="ml-auto sm:ml-0">
          <StepDots steps={r.steps} />
        </span>
      </div>
      {GROUPS.map((g) => (
        <div key={g.key} className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{g.title}</p>
          {r.steps
            .filter((s) => s.group === g.key)
            .map((s) => (
              <StepRow key={s.n} s={s} r={r} onChange={onChange} />
            ))}
        </div>
      ))}
    </div>
  )
}
