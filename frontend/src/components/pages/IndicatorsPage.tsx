import { useRef } from 'react'
import { CardProgress, ProgressStrip, TabReadCount } from '../learn/ReadProgress'
import { useReadingTracker } from '../../lib/lessonProgress'
import { previousPage } from '../../hooks/useHashRoute'
import { useScrollMemory } from '../../hooks/useScrollMemory'
import {
  INDICATOR_GUIDES,
  PRO_WORKFLOW,
  indicatorByKey,
  type IndicatorGuide,
  type IndicatorSignal,
} from '../../lib/indicatorGuide'
import { IndicatorDemo } from '../learn/IndicatorDemo'
import { ErrorNote } from '../ui/ErrorNote'
import { BackLink } from '../ui/BackLink'
import { GoLink } from '../ui/GoLink'

const ACCENT = '#46b3a3' // shared Learn identity colour

// ---- grid (embedded in the Learn library shell) -----------------------------

/** The technical-indicators reference under Learn → Indicators. The five the
 *  chart can overlay, each translated + cross-checked, with a live-math demo. */
export function IndicatorGrid() {
  useScrollMemory('learn:indicators') // back from an indicator keeps your place
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-hairline bg-surface/60 px-3 py-2.5">
        <TabReadCount ids={INDICATOR_GUIDES.map((x) => `indicator:${x.key}`)} />
        <p className="min-w-0 flex-1 basis-[22rem] text-[12.5px] leading-snug text-ink-muted">
          The five indicators you can toggle on any chart — what each one measures, how it’s built, how
          to read it, and how professional traders actually get an edge with it. Every demo chart is{' '}
          <span className="font-semibold text-ink-2">real output</span> from the same maths the live
          chart uses. Blended from the trading notes and public references.
        </p>
      </div>

      {/* How pros combine them — the cross-cutting workflow, up front. */}
      <div
        className="rounded-xl border p-4"
        style={{ borderColor: `${ACCENT}55`, backgroundColor: `${ACCENT}0e` }}
      >
        <div className="mb-2.5 flex items-center gap-2">
          <span aria-hidden className="text-lg">🎯</span>
          <h3 className="text-[13px] font-semibold uppercase tracking-wider" style={{ color: ACCENT }}>
            How pros combine them
          </h3>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {PRO_WORKFLOW.map((w) => (
            <div key={w.title} className="flex items-start gap-2">
              <span aria-hidden className="mt-0.5 text-[13px]" style={{ color: ACCENT }}>
                ▸
              </span>
              <p className="text-[12.5px] leading-relaxed text-ink-2">
                <span className="font-semibold text-ink">{w.title}.</span> {w.detail}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {INDICATOR_GUIDES.map((g) => (
          <IndicatorCard key={g.key} guide={g} />
        ))}
      </div>
    </div>
  )
}

function PlacementChip({ placement }: { placement: IndicatorGuide['placement'] }) {
  const overlay = placement === 'overlay'
  return (
    <span
      className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
      style={{
        borderColor: overlay ? '#e6b42266' : '#5aa9e666',
        color: overlay ? '#e6b422' : '#5aa9e6',
      }}
      title={overlay ? 'Drawn over the price candles' : 'Drawn in a sub-pane below the price'}
    >
      {overlay ? 'On Price' : 'Sub-Pane'}
    </span>
  )
}

function IndicatorCard({ guide: g }: { guide: IndicatorGuide }) {
  return (
    <a
      href={`#/learn/indicators/${g.key}`}
      className="ui-lift group flex flex-col gap-3 rounded-xl border border-hairline bg-surface p-3.5 hover:border-edge"
    >
      <div className="flex items-center gap-2">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-lg"
          style={{ backgroundColor: `${g.color}1c` }}
        >
          {g.icon}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-[14px] font-semibold text-ink">{g.name}</h4>
          <p className="truncate text-[11px] text-ink-muted">{g.nameZh}</p>
        </div>
        <PlacementChip placement={g.placement} />
      </div>

      {/* live-math preview */}
      <div className="overflow-hidden rounded-lg border border-hairline bg-page/40 px-1.5 py-1">
        <IndicatorDemo indicator={g.key} variant="card" />
      </div>

      <p className="text-[12.5px] leading-relaxed text-ink-2">{g.tagline}</p>
      <span
        className="mt-auto inline-flex w-fit rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        style={{ backgroundColor: `${g.color}1c`, color: g.color }}
      >
        {g.measures}
      </span>
      <CardProgress id={`indicator:${g.key}`} />
    </a>
  )
}

// ---- detail -----------------------------------------------------------------

export function IndicatorDetail({ indicatorKey }: { indicatorKey: string }) {
  const g = indicatorByKey(indicatorKey)
  const back = previousPage()
  const box = useRef<HTMLDivElement>(null)
  const progress = useReadingTracker(`indicator:${indicatorKey}`, box, null)

  if (!g)
    return (
      <div className="space-y-4">
        <BackLink onClick={() => (window.location.hash = '#/learn/indicators')} label="Indicators" />
        <ErrorNote>Unknown indicator “{indicatorKey}”.</ErrorNote>
      </div>
    )

  return (
    <div ref={box} className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="space-y-3">
        <BackLink onClick={back.go} label={back.label} title={g.name} />
        <ProgressStrip p={progress} />
      </div>

      <header className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
          <span
            className="rounded-full px-2 py-0.5 font-semibold"
            style={{ backgroundColor: `${g.color}22`, color: g.color }}
          >
            {g.measures}
          </span>
          <PlacementChip placement={g.placement} />
        </div>
        <h1 className="flex items-center gap-3 text-3xl font-bold leading-tight text-ink text-balance">
          <span
            aria-hidden
            className="flex h-11 w-11 items-center justify-center rounded-xl text-2xl"
            style={{ backgroundColor: `${g.color}1c` }}
          >
            {g.icon}
          </span>
          {g.name} <span className="text-ink-muted">· {g.nameZh}</span>
        </h1>
        <p className="font-mono text-[12px] text-ink-muted">{g.params}</p>
      </header>

      {/* summary hero */}
      <div
        className="rounded-xl border p-5 text-[15px] leading-relaxed text-ink"
        style={{ borderColor: `${g.color}55`, backgroundColor: `${g.color}12` }}
      >
        {g.summary}
      </div>

      {/* live-math demo */}
      <figure className="space-y-2 rounded-xl border border-hairline bg-surface p-4">
        <IndicatorDemo indicator={g.key} variant="full" />
        <figcaption className="text-[11px] leading-relaxed text-ink-muted">
          Real output of the {g.name} maths on a sample path (a decline → base → breakout). Same
          calculation the live chart runs. <DemoLegend guide={g} />
        </figcaption>
      </figure>

      {/* how it works + how to read */}
      <div className="grid gap-6 lg:grid-cols-2">
        <BulletCard title="How it’s built" items={g.how} />
        <BulletCard title="How to read it" items={g.read} />
      </div>

      {/* PRO TIPS — highlighted */}
      <section
        className="space-y-3 rounded-xl border p-5"
        style={{ borderColor: `${ACCENT}66`, backgroundColor: `${ACCENT}0e` }}
      >
        <div className="flex items-center gap-2">
          <span aria-hidden className="text-lg">⭐</span>
          <h3 className="text-[13px] font-semibold uppercase tracking-wider" style={{ color: ACCENT }}>
            How pros use it
          </h3>
        </div>
        <ul className="space-y-2.5">
          {g.proTips.map((t, i) => (
            <li key={i} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-ink">
              <span
                aria-hidden
                className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-black"
                style={{ backgroundColor: ACCENT }}
              >
                {i + 1}
              </span>
              {t}
            </li>
          ))}
        </ul>
      </section>

      {/* signals */}
      <section className="space-y-3">
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
          Signals to watch
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {g.signals.map((s, i) => (
            <SignalCard key={i} signal={s} />
          ))}
        </div>
      </section>

      {/* pitfalls */}
      <section className="space-y-2.5 rounded-xl border border-down/30 bg-down/5 p-4">
        <div className="flex items-center gap-2">
          <span aria-hidden className="text-base">⚠️</span>
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-down">
            Common mistakes
          </h3>
        </div>
        <ul className="space-y-1.5">
          {g.pitfalls.map((t, i) => (
            <li key={i} className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-2">
              <span aria-hidden className="mt-0.5 text-down">✕</span>
              {t}
            </li>
          ))}
        </ul>
      </section>

      {/* from the trading notes */}
      <section
        className="flex items-start gap-3 rounded-xl border p-4"
        style={{ borderColor: '#a78bfa55', backgroundColor: '#a78bfa10' }}
      >
        <span aria-hidden className="mt-0.5 text-lg">📓</span>
        <div className="space-y-1">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: '#a78bfa' }}>
            From the trading notes
          </h3>
          <p className="text-[13.5px] leading-relaxed text-ink-2">{g.note}</p>
        </div>
      </section>

      {/* usage hint + sources */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
        <p className="text-[12px] text-ink-muted">
          Toggle <span className="font-semibold text-ink-2">{g.abbr}</span> on from the{' '}
          <span className="font-semibold text-ink-2">Indicators</span> row above any chart in the app.
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[11px] uppercase tracking-wider text-ink-muted">Sources</span>
          {g.sources.map((s) => (
            <GoLink
              key={s.url}
              href={s.url}
              target="_blank"
              rel="noreferrer"
              external
            >
              {s.label}
            </GoLink>
          ))}
        </div>
      </div>
    </div>
  )
}

// ---- shared bits ------------------------------------------------------------

const SIGNAL_META: Record<IndicatorSignal['kind'], { cls: string; mark: string }> = {
  bull: { cls: 'border-up/40', mark: '▲' },
  bear: { cls: 'border-down/40', mark: '▼' },
  neutral: { cls: 'border-hairline', mark: '●' },
}
const SIGNAL_TONE: Record<IndicatorSignal['kind'], string> = {
  bull: 'text-up',
  bear: 'text-down',
  neutral: 'text-ink-muted',
}

function SignalCard({ signal: s }: { signal: IndicatorSignal }) {
  const m = SIGNAL_META[s.kind]
  return (
    <div className={`rounded-xl border bg-surface p-3.5 ${m.cls}`}>
      <div className="mb-1 flex items-center gap-2">
        <span className={`text-[13px] font-bold ${SIGNAL_TONE[s.kind]}`}>{m.mark}</span>
        <h4 className="text-[13.5px] font-semibold text-ink">{s.title}</h4>
      </div>
      <p className="text-[12.5px] leading-relaxed text-ink-2">{s.detail}</p>
    </div>
  )
}

function BulletCard({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">{title}</h3>
      <ul className="space-y-1.5">
        {items.map((t, i) => (
          <li key={i} className="flex items-start gap-2 text-[13px] text-ink-2">
            <span
              aria-hidden
              className="mt-[7px] h-1 w-1 shrink-0 rounded-full"
              style={{ backgroundColor: ACCENT }}
            />
            <span className="leading-relaxed">{t}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

// A tiny colour key so the demo lines are readable without guessing.
function DemoLegend({ guide: g }: { guide: IndicatorGuide }) {
  const items: [string, string][] =
    g.key === 'bollinger'
      ? [['#e6b422', 'Upper'], ['#e35d9c', 'Basis (SMA20)'], ['#3987e5', 'Lower']]
      : g.key === 'macd'
        ? [['#3987e5', 'MACD'], ['#fab219', 'Signal'], ['#0ca30c', 'Histogram +/−']]
        : g.key === 'stochastic'
          ? [['#c084d8', '%K'], ['#5aa9e6', '%D']]
          : g.key === 'rsi'
            ? [['#c084d8', 'RSI']]
            : [['#0ca30c', 'Up bar'], ['#d03b3b', 'Down bar']]
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 align-middle">
      {items.map(([c, label]) => (
        <span key={label} className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: c }} />
          {label}
        </span>
      ))}
    </span>
  )
}

