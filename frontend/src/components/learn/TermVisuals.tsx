// Pictures for the Financial Terms guide (lib/terms): a zone bar (cheap / fair /
// pricey with the bakery marked), comparison bars (or a funnel), a split bar,
// a timeline and a tiny line chart. Plain HTML / SVG in the app palette; every
// label is bilingual and follows the reader's EN / 中文 / Both choice.
import { createContext, useContext, type ReactNode } from 'react'
import type { L, TermVisual, Tone } from '../../lib/terms'

export type TermLang = 'en' | 'zh' | 'both'
export const TermLangContext = createContext<TermLang>('both')
export const useTermLang = () => useContext(TermLangContext)

/** Running text in the chosen language; Both = English, then Chinese under it. */
export function T({ l, className = '' }: { l: L; className?: string }) {
  const lang = useTermLang()
  if (lang === 'en') return <span className={className}>{l.en}</span>
  if (lang === 'zh' || l.en === l.zh) return <span className={className}>{l.zh}</span>
  return (
    <span className={`flex flex-col gap-1 ${className}`}>
      <span>{l.en}</span>
      <span className="text-ink-2/90">{l.zh}</span>
    </span>
  )
}

/** A short label: Both = "English · 中文" on one line. */
export function Lb({ l }: { l: L }) {
  const lang = useTermLang()
  if (lang === 'en') return <>{l.en}</>
  if (lang === 'zh') return <>{l.zh}</>
  return l.en === l.zh ? (
    <>{l.en}</>
  ) : (
    <>
      {l.en} <span className="text-ink-muted">· {l.zh}</span>
    </>
  )
}

export const TONE: Record<Tone, string> = {
  good: 'var(--color-up)',
  ok: 'var(--color-warn)',
  bad: 'var(--color-down)',
  neutral: 'var(--color-brand)',
}
const tint = (tone: Tone, pct: number) => `color-mix(in srgb, ${TONE[tone]} ${pct}%, transparent)`

function Frame({ title, caption, children }: { title: L; caption?: L; children: ReactNode }) {
  return (
    <figure className="space-y-3">
      <figcaption className="text-[12px] font-semibold text-ink-2">
        <Lb l={title} />
      </figcaption>
      {children}
      {caption && (
        <p className="text-[11.5px] leading-snug text-ink-muted">
          <Lb l={caption} />
        </p>
      )}
    </figure>
  )
}

function Zones({ v }: { v: Extract<TermVisual, { kind: 'zones' }> }) {
  const span = v.max - v.min
  const pos = (x: number) => Math.max(0, Math.min(100, ((x - v.min) / span) * 100))
  let from = v.min
  const fmt = (x: number) => (v.unit === '$' ? `$${x}` : v.unit ? `${x}${v.unit}` : String(x))
  return (
    <Frame title={v.title}>
      <div className="relative pt-7">
        {v.marker && (
          <div className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${pos(v.marker.value)}%` }}>
            <span className="whitespace-nowrap rounded-md bg-ink px-1.5 py-0.5 text-[11px] font-bold text-page">
              <Lb l={v.marker.label} />
            </span>
            <span className="mx-auto block h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-ink" />
          </div>
        )}
        <div className="flex h-9 overflow-hidden rounded-lg">
          {v.zones.map((z, i) => {
            const w = ((Math.min(z.to, v.max) - from) / span) * 100
            from = z.to
            return (
              <div
                key={i}
                className="flex min-w-0 items-center justify-center border-r-2 border-surface px-1 text-center text-[11px] font-semibold last:border-r-0"
                style={{ width: `${w}%`, background: `linear-gradient(180deg, ${tint(z.tone, 34)}, ${tint(z.tone, 18)})`, color: TONE[z.tone] }}
              >
                <span className="truncate">
                  <Lb l={z.label} />
                </span>
              </div>
            )
          })}
        </div>
        <div className="relative mt-1 h-4 text-[10.5px] tabular-nums text-ink-muted">
          <span className="absolute left-0">{fmt(v.min)}</span>
          {v.zones.slice(0, -1).map((z, i) => (
            <span key={i} className="absolute -translate-x-1/2" style={{ left: `${pos(z.to)}%` }}>
              {fmt(z.to)}
            </span>
          ))}
          <span className="absolute right-0">{fmt(v.max)}+</span>
        </div>
      </div>
    </Frame>
  )
}

function Bars({ v }: { v: Extract<TermVisual, { kind: 'bars' }> }) {
  const max = Math.max(...v.items.map((i) => i.value))
  // the size-class bars span 2 → 1000: a square-root scale keeps the small ones visible
  const scale = max / Math.min(...v.items.map((i) => i.value)) > 50 ? (x: number) => Math.sqrt(x / max) : (x: number) => x / max
  return (
    <Frame title={v.title} caption={v.caption}>
      <div className="space-y-2.5">
        {v.items.map((it, i) => {
          const tone = it.tone ?? 'neutral'
          return (
            <div key={i} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
              <span className="text-[12px] leading-tight text-ink-2">
                <Lb l={it.label} />
              </span>
              <div className={`flex items-center gap-2 ${v.funnel ? 'justify-start' : ''}`}>
                <div className="h-3.5 flex-1 rounded-full bg-edge/50">
                  <div
                    className="ui-rise h-full rounded-full"
                    style={{
                      width: `${Math.max(3, scale(it.value) * 100)}%`,
                      background: `linear-gradient(90deg, ${tint(tone, 55)}, ${TONE[tone]})`,
                      animationDelay: `${i * 70}ms`,
                    }}
                  />
                </div>
                <span className="w-24 shrink-0 text-right text-[12px] font-semibold tabular-nums text-ink">{it.text ?? it.value}</span>
              </div>
            </div>
          )
        })}
      </div>
    </Frame>
  )
}

function Split({ v }: { v: Extract<TermVisual, { kind: 'split' }> }) {
  const total = v.parts.reduce((a, p) => a + p.value, 0)
  return (
    <Frame title={v.title} caption={v.caption}>
      <div className="flex h-9 overflow-hidden rounded-lg">
        {v.parts.map((p, i) => {
          const tone = p.tone ?? 'neutral'
          return (
            <div
              key={i}
              className="flex min-w-0 items-center justify-center border-r-2 border-surface text-[11px] font-bold last:border-r-0"
              style={{ width: `${(p.value / total) * 100}%`, background: `linear-gradient(180deg, ${tint(tone, 70)}, ${tint(tone, 45)})`, color: 'var(--color-page, #0b1214)' }}
              title={p.text}
            >
              <span className="truncate px-1">{p.value / total >= 0.12 ? p.text : ''}</span>
            </div>
          )
        })}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {v.parts.map((p, i) => (
          <li key={i} className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: TONE[p.tone ?? 'neutral'] }} />
            <Lb l={p.label} />
            {p.text && <span className="font-semibold tabular-nums text-ink">{p.text}</span>}
          </li>
        ))}
      </ul>
    </Frame>
  )
}

function Timeline({ v }: { v: Extract<TermVisual, { kind: 'timeline' }> }) {
  return (
    <Frame title={v.title} caption={v.caption}>
      <div className="relative">
        <div className="absolute left-0 right-0 top-[1.9rem] h-0.5 bg-edge" />
        <ol className="relative grid gap-2" style={{ gridTemplateColumns: `repeat(${v.points.length}, minmax(0, 1fr))` }}>
          {v.points.map((p, i) => {
            const tone = p.tone ?? 'neutral'
            return (
              <li key={i} className="flex flex-col items-center gap-1.5 text-center">
                <span className="text-[11px] font-semibold tabular-nums text-ink-muted">
                  <Lb l={p.at} />
                </span>
                <span className="h-3 w-3 rounded-full ring-4 ring-surface" style={{ background: TONE[tone] }} />
                <span className="text-[11.5px] leading-tight text-ink-2">
                  <Lb l={p.label} />
                </span>
              </li>
            )
          })}
        </ol>
      </div>
    </Frame>
  )
}

function Line({ v }: { v: Extract<TermVisual, { kind: 'line' }> }) {
  const W = 320
  const H = 120
  const all = v.series.flatMap((s) => s.values)
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const x = (i: number) => 8 + (i / (v.x.length - 1)) * (W - 16)
  const y = (val: number) => H - 10 - ((val - lo) / (hi - lo || 1)) * (H - 24)
  const fmt = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : String(+n.toFixed(2)))
  return (
    <Frame title={v.title} caption={v.caption}>
      <svg viewBox={`0 0 ${W} ${H + 14}`} className="w-full max-w-md" role="img">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={W} y1={10 + f * (H - 20)} y2={10 + f * (H - 20)} className="stroke-edge/60" strokeDasharray="2 4" />
        ))}
        {v.series.map((s, si) => {
          const c = TONE[s.tone ?? 'neutral']
          const last = s.values.length - 1
          return (
            <g key={si}>
              <polyline points={s.values.map((val, i) => `${x(i)},${y(val)}`).join(' ')} fill="none" stroke={c} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
              {s.values.map((val, i) => (
                <circle key={i} cx={x(i)} cy={y(val)} r={i === last ? 3.5 : 2} fill={c} />
              ))}
              <text x={x(last) - 4} y={y(s.values[last]) - 7} textAnchor="end" className="fill-ink text-[10px] font-semibold">
                {v.unit === '$' ? `$${fmt(s.values[last])}` : `${fmt(s.values[last])}${v.unit ?? ''}`}
              </text>
            </g>
          )
        })}
        {v.x.map((lab, i) => (
          <text key={i} x={x(i)} y={H + 12} textAnchor="middle" className="fill-ink-muted text-[9.5px]">
            {lab}
          </text>
        ))}
      </svg>
      {v.series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {v.series.map((s, i) => (
            <li key={i} className="flex items-center gap-1.5 text-[12px] text-ink-2">
              <span className="h-0.5 w-4 rounded" style={{ background: TONE[s.tone ?? 'neutral'] }} />
              <Lb l={s.label} />
            </li>
          ))}
        </ul>
      )}
    </Frame>
  )
}

export function TermVisualView({ v }: { v: TermVisual }) {
  switch (v.kind) {
    case 'zones':
      return <Zones v={v} />
    case 'bars':
      return <Bars v={v} />
    case 'split':
      return <Split v={v} />
    case 'timeline':
      return <Timeline v={v} />
    case 'line':
      return <Line v={v} />
  }
}
