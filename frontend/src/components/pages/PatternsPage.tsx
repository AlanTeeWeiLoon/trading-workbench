import { CardProgress, ProgressStrip, TabReadCount } from '../learn/ReadProgress'
import { useReadingTracker } from '../../lib/lessonProgress'
import { useMemo, useRef, useState } from 'react'
import {
  getBounceShapes,
  getBounceShapeStats,
  getPatterns,
  getPatternExitStats,
} from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useLocalState } from '../../hooks/usePersistentState'
import { useScrollMemory } from '../../hooks/useScrollMemory'
import { previousPage } from '../../hooks/useHashRoute'
import type {
  BounceShapeDef,
  BounceShapeStat,
  CandleCat,
  CandleDir,
  CandlePatternDef,
} from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { CandlestickDiagram } from '../learn/CandlestickDiagram'
import { PatternExitDrawer } from '../patterns/PatternExitDrawer'
import { useCandleExitSet } from '../../lib/candleExitSetStore'
import { BackLink } from '../ui/BackLink'
import { InfoTip } from '../ui/Tooltip'

const ACCENT = '#46b3a3' // shared with the Learn module

const CATEGORY_LABEL: Record<CandleCat, string> = {
  single: 'Single-candle patterns',
  dual: 'Two-candle patterns',
  triple: 'Three-candle patterns',
  multi: 'Multi-candle patterns (4–5)',
}
const CATEGORY_ORDER: CandleCat[] = ['single', 'dual', 'triple', 'multi']

const BIAS: Record<CandleDir, { label: string; cls: string }> = {
  bullish: { label: '▲ Bullish', cls: 'border-up/50 text-up' },
  bearish: { label: '▼ Bearish', cls: 'border-down/50 text-down' },
}

function BiasChip({ dir }: { dir: CandleDir }) {
  const b = BIAS[dir]
  return (
    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${b.cls}`}>
      {b.label}
    </span>
  )
}

// ---- embeddable grid (rendered inside the Learn library shell) ---------------

type Family = 'candlestick' | 'bounce'

/** The pattern library under the Learn "Patterns" tab. Two families, kept in
 *  their own categories: the candlestick reversal patterns, and the four
 *  EMA-test reversal shapes the Bounce detector trades. */
export function PatternGrid() {
  // remembered, so opening a pattern and coming back keeps your place
  const [family, setFamily] = useLocalState<Family>('learn.patterns.family', 'candlestick')
  // Family switcher — candlestick shapes vs the EMA-bounce shapes
  const tabs = (
    <div className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-hairline bg-page/40 p-1">
      <FamilyTab active={family === 'candlestick'} onClick={() => setFamily('candlestick')}>
        🕯️ Candlestick Reversals
      </FamilyTab>
      <FamilyTab active={family === 'bounce'} onClick={() => setFamily('bounce')}>
        📈 EMA Bounce Shapes
      </FamilyTab>
    </div>
  )
  return (
    <>
      {family === 'candlestick' ? <CandlestickGrid tabs={tabs} /> : <BounceGrid tabs={tabs} />}
    </>
  )
}

function FamilyTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-semibold transition ${
        active ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

function CandlestickGrid({ tabs }: { tabs: React.ReactNode }) {
  const patterns = usePolling(getPatterns, 600_000)
  // The accumulated exit win-rate, recorded across every backtest run — not tied
  // to one setup, so it can drive the drawer's Good% right here on Learn.
  const exitStats = usePolling(() => getPatternExitStats(), 120_000)
  const [dir, setDir] = useLocalState<CandleDir | null>('learn.patterns.dir', null)
  useScrollMemory('learn:patterns')
  const [exitOpen, setExitOpen] = useState(false)
  const { patterns: exitSet } = useCandleExitSet()

  const groups = useMemo(() => {
    const rows = (patterns.data ?? []).filter((p) => !dir || p.direction === dir)
    return CATEGORY_ORDER.map((cat) => ({
      cat,
      items: rows.filter((p) => p.category === cat),
    })).filter((g) => g.items.length > 0)
  }, [patterns.data, dir])

  return (
    <div className="space-y-5">
      {/* One toolbar panel: what you're looking at + filters on top, what it is
          and the shared exit rule underneath (was five loose rows). */}
      <div className="@container/pt space-y-2.5 rounded-xl border border-hairline bg-surface/60 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {tabs}
          <TabReadCount ids={(patterns.data ?? []).map((p) => `pattern:${p.key}`)} />
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <FilterChip active={dir === null} onClick={() => setDir(null)}>
              All
            </FilterChip>
            <FilterChip active={dir === 'bullish'} onClick={() => setDir('bullish')} tone="up">
              ▲ Bullish
            </FilterChip>
            <FilterChip active={dir === 'bearish'} onClick={() => setDir('bearish')} tone="down">
              ▼ Bearish
            </FilterChip>
          </div>
        </div>
        <div className="grid items-center gap-2.5 px-1 @4xl/pt:grid-cols-[minmax(0,1fr)_auto]">
          <p className="text-[12.5px] leading-snug text-ink-muted">
            Reversal candle formations from the trading notes — each with a diagram, the exact rules the
            detector checks, and how to spot it on a live chart. The same logic powers the screener scan and the backtest.
          </p>
          {/* the shared backtest exit-pattern set, managed from here too */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-hairline bg-page/40 py-1.5 pl-2.5 pr-1.5">
            <span aria-hidden>🚪</span>
            <span className="text-[12px] text-ink-muted">
              <b className="font-semibold text-ink">Exit Rule:</b>{' '}
              <span className="font-semibold text-ink-2">{exitSet.length === 0 ? 'all opposing patterns' : `${exitSet.length} selected`}</span>
            </span>
            <InfoTip
              content={'Exit rule: which candlesticks close a backtest trade early\nShared: the same set as the Backtest page\nGood%: accumulates across every backtest run'}
            />
            <button
              type="button"
              onClick={() => setExitOpen(true)}
              className="ml-auto shrink-0 cursor-pointer rounded-md border border-edge px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink"
            >
              Manage
            </button>
          </div>
        </div>
      </div>
      <PatternExitDrawer
        open={exitOpen}
        onClose={() => setExitOpen(false)}
        patterns={patterns.data ?? []}
        quality={exitStats.data ?? null}
        qualityHint={
          <>
            Tick the patterns that should close a trade early.{' '}
            <span className="font-semibold text-ink-2">Good%</span> is the lifetime rate accumulated
            across every backtest run — run more backtests to sharpen it.
          </>
        }
        defaultDir="bearish"
      />

      {patterns.error && <ErrorNote onRetry={patterns.refresh}>{patterns.error}</ErrorNote>}
      {patterns.data === null ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonBar key={i} className="h-40 w-full" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.cat} className="space-y-2.5">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
                {CATEGORY_LABEL[g.cat]}
              </h3>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {g.items.map((p) => (
                  <PatternCard key={p.key} pattern={p} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function BounceGrid({ tabs }: { tabs: React.ReactNode }) {
  const shapes = usePolling(getBounceShapes, 600_000)
  const stats = usePolling(getBounceShapeStats, 600_000)
  const statByKey = useMemo(() => {
    const m: Record<string, BounceShapeStat> = {}
    for (const st of stats.data?.shapes ?? []) m[st.key] = st
    return m
  }, [stats.data])

  return (
    <div className="space-y-4">
      <div className="space-y-2.5 rounded-xl border border-hairline bg-surface/60 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {tabs}
          <TabReadCount ids={(shapes.data ?? []).map((x) => `bounce:${x.key}`)} />
          {stats.data != null && stats.data.total_trades > 0 && (
            <span className="ml-auto text-[12px] text-ink-muted">
              Win rates from your {stats.data.total_trades} saved Bounce trade{stats.data.total_trades === 1 ? '' : 's'} across{' '}
              {stats.data.from_runs} run{stats.data.from_runs === 1 ? '' : 's'}
            </span>
          )}
        </div>
      <p className="px-1 text-[12.5px] leading-snug text-ink-muted">
        The reversal shapes the <span className="font-semibold text-ink-2">Bounce</span> strategy
        looks for when a candle tests a moving average — how the reversal candle interacts with the
        tested <span style={{ color: ACCENT }}>EMA line</span> (shown dashed): the four shapes whose
        wick pierces the line, plus the opt-in near-EMA shape that stops just above it. The same
        logic gates the Bounce screener scan and backtest. Long-side shown; the short side mirrors.
      </p>
      </div>
      {shapes.error && <ErrorNote onRetry={shapes.refresh}>{shapes.error}</ErrorNote>}
      {shapes.data === null ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBar key={i} className="h-40 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {shapes.data.map((s) => (
            <BounceShapeCard key={s.key} shape={s} stat={statByKey[s.key]} />
          ))}
        </div>
      )}
    </div>
  )
}

// A win rate reads green ≥50% / red <50%, but stays muted on a thin sample
// (<5 trades) so a 1-trade "0%" or "100%" doesn't look authoritative.
function winTone(stat?: BounceShapeStat): string {
  if (!stat || stat.win_rate == null) return 'text-ink-muted'
  if (stat.trades < 5) return 'text-ink-2'
  return stat.win_rate >= 50 ? 'text-up' : 'text-down'
}

function BounceShapeCard({ shape: s, stat }: { shape: BounceShapeDef; stat?: BounceShapeStat }) {
  return (
    <a
      href={`#/learn/patterns/bounce/${s.key}`}
      className="ui-lift group flex flex-col gap-2 rounded-lg border border-hairline bg-surface p-2.5 hover:border-edge"
    >
      <div className="overflow-hidden rounded-md border border-hairline bg-surface/40">
        <CandlestickDiagram spec={{ ...s.diagram, annotations: [] }} ariaLabel={`${s.name} diagram`} compact />
      </div>
      <div className="flex items-start gap-1.5">
        <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{s.name}</h4>
        {!s.documented && (
          <span
            className="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase"
            style={{ borderColor: `${ACCENT}66`, color: ACCENT }}
            title="Our addition beyond the three documented shapes"
          >
            + Added
          </span>
        )}
      </div>
      {/* Realised win rate from saved backtests (muted until any exist). */}
      {stat && (
        <p className="text-[11px] text-ink-muted">
          {stat.trades > 0 ? (
            <>
              <span className={`font-semibold ${winTone(stat)}`}>{stat.win_rate!.toFixed(0)}%</span> win ·{' '}
              {stat.trades} trade{stat.trades === 1 ? '' : 's'}
            </>
          ) : (
            'No saved trades yet'
          )}
        </p>
      )}
      <CardProgress id={`bounce:${s.key}`} />
    </a>
  )
}

function PatternCard({ pattern: p }: { pattern: CandlePatternDef }) {
  return (
    <a
      href={`#/learn/patterns/${p.key}`}
      className="ui-lift group flex flex-col gap-2 rounded-lg border border-hairline bg-surface p-2.5 hover:border-edge"
    >
      <div className="overflow-hidden rounded-md border border-hairline bg-surface/40">
        <CandlestickDiagram spec={{ ...p.diagram, annotations: [] }} ariaLabel={`${p.name_en} diagram`} compact />
      </div>
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-[13px] font-semibold text-ink group-hover:text-ink">{p.name_en}</h4>
          <p className="truncate text-[11px] text-ink-muted">{p.name_zh}</p>
        </div>
        <BiasChip dir={p.direction} />
      </div>
      <CardProgress id={`pattern:${p.key}`} />
    </a>
  )
}

// ---- detail ------------------------------------------------------------------

export function PatternDetail({ patternKey }: { patternKey: string }) {
  const patterns = usePolling(getPatterns, 600_000)
  const back = previousPage()
  const box = useRef<HTMLDivElement>(null)
  const progress = useReadingTracker(`pattern:${patternKey}`, box, null)

  if (patterns.error)
    return (
      <div className="space-y-4">
        <BackLink onClick={() => (window.location.hash = '#/learn/patterns')} label="Candlestick Patterns" />
        <ErrorNote>{patterns.error}</ErrorNote>
      </div>
    )
  if (patterns.data === null) return <SkeletonBar className="h-96 w-full" />

  const p = patterns.data.find((x) => x.key === patternKey)
  if (!p)
    return (
      <div className="space-y-4">
        <BackLink onClick={() => (window.location.hash = '#/learn/patterns')} label="Candlestick Patterns" />
        <ErrorNote>Unknown pattern “{patternKey}”.</ErrorNote>
      </div>
    )

  return (
    <div ref={box} className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="space-y-3">
        <BackLink onClick={back.go} label={back.label} title={p.name_en} />
        <ProgressStrip p={progress} />
      </div>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
          <span
            className="rounded-full px-2 py-0.5 font-semibold"
            style={{ backgroundColor: `${ACCENT}22`, color: ACCENT }}
          >
            {CATEGORY_LABEL[p.category]}
          </span>
          <BiasChip dir={p.direction} />
          <span>appears in a{p.trend === 'up' ? 'n up' : ' down'}trend</span>
        </div>
        <h1 className="text-3xl font-bold leading-tight text-ink text-balance">
          {p.name_en} <span className="text-ink-muted">· {p.name_zh}</span>
        </h1>
        {p.aka.length > 0 && (
          <p className="text-[12.5px] text-ink-muted">Also known as: {p.aka.join(' · ')}</p>
        )}
      </header>

      <div
        className="rounded-xl border p-5 text-[15px] leading-relaxed text-ink"
        style={{ borderColor: `${ACCENT}55`, backgroundColor: `${ACCENT}12` }}
      >
        {p.summary}
      </div>

      <ShadowCallout role={p.shadow_role} note={p.shadow_note} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-hairline bg-surface p-4">
          <CandlestickDiagram spec={p.diagram} ariaLabel={`${p.name_en} annotated diagram`} />
        </div>
        <div className="space-y-5">
          <BulletCard title="Formation" items={p.formation} />
          <BulletCard title="How the detector spots it" items={p.detection} mono />
          <BulletCard title="Reading it on a live chart" items={p.how_to_spot} />
        </div>
      </div>
    </div>
  )
}

// ---- EMA bounce shape detail -------------------------------------------------

export function BounceShapeDetail({ shapeKey }: { shapeKey: string }) {
  const shapes = usePolling(getBounceShapes, 600_000)
  const stats = usePolling(getBounceShapeStats, 600_000)
  const back = previousPage()
  const backToLib = () => (window.location.hash = '#/learn/patterns')
  const box = useRef<HTMLDivElement>(null)
  const progress = useReadingTracker(`bounce:${shapeKey}`, box, null)

  if (shapes.error)
    return (
      <div className="space-y-4">
        <BackLink onClick={backToLib} label="Patterns" />
        <ErrorNote>{shapes.error}</ErrorNote>
      </div>
    )
  if (shapes.data === null) return <SkeletonBar className="h-96 w-full" />

  const s = shapes.data.find((x) => x.key === shapeKey)
  if (!s)
    return (
      <div className="space-y-4">
        <BackLink onClick={backToLib} label="Patterns" />
        <ErrorNote>Unknown bounce shape “{shapeKey}”.</ErrorNote>
      </div>
    )

  return (
    <div ref={box} className="mx-auto max-w-5xl space-y-6 pb-12">
      <div className="space-y-3">
        <BackLink onClick={back.go} label={back.label} title={s.name} />
        <ProgressStrip p={progress} />
      </div>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
          <span
            className="rounded-full px-2 py-0.5 font-semibold"
            style={{ backgroundColor: `${ACCENT}22`, color: ACCENT }}
          >
            EMA Bounce Shape
          </span>
          <span
            className="rounded border px-1.5 py-0.5 font-semibold uppercase"
            style={{ borderColor: `${ACCENT}55`, color: ACCENT }}
          >
            {s.documented ? 'In the Strategy Doc' : '+ Our Addition'}
          </span>
        </div>
        <h1 className="text-3xl font-bold leading-tight text-ink text-balance">{s.name}</h1>
        <Hint className="text-[12.5px]">
          One of the shapes the Bounce detector reads when a candle tests an EMA. Long-side shown;
          the short side mirrors.
        </Hint>
      </header>

      <div
        className="rounded-xl border p-5 text-[15px] leading-relaxed text-ink"
        style={{ borderColor: `${ACCENT}55`, backgroundColor: `${ACCENT}12` }}
      >
        {s.summary}
      </div>

      <BounceStatPanel
        stat={stats.data?.shapes.find((x) => x.key === shapeKey)}
        fromRuns={stats.data?.from_runs ?? 0}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-hairline bg-surface p-4">
          <CandlestickDiagram spec={s.diagram} ariaLabel={`${s.name} annotated diagram`} />
        </div>
        <div className="space-y-5">
          <BulletCard title="Formation" items={s.formation} />
          <BulletCard title="How the detector spots it" items={s.detection} mono />
          <BulletCard title="Reading it on a live chart" items={s.how_to_spot} />
        </div>
      </div>
    </div>
  )
}

// Realised performance of this shape from the user's saved Bounce backtests.
function BounceStatPanel({ stat, fromRuns }: { stat?: BounceShapeStat; fromRuns: number }) {
  const has = stat != null && stat.trades > 0
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        From Your Saved Backtests
      </p>
      {has ? (
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <BounceStat label="Win Rate" value={`${stat!.win_rate!.toFixed(0)}%`} tone={winTone(stat)} big />
          <BounceStat label="Trades" value={`${stat!.trades}`} />
          <BounceStat
            label="Avg R"
            value={`${stat!.avg_r! > 0 ? '+' : ''}${stat!.avg_r!.toFixed(2)}`}
            tone={stat!.avg_r! >= 0 ? 'text-up' : 'text-down'}
          />
          <p className="w-full text-[11px] text-ink-muted">
            {stat!.trades < 5 ? 'Thin sample — indicative only. ' : ''}
            Across {fromRuns} saved run{fromRuns === 1 ? '' : 's'} of the Bounce strategy.
          </p>
        </div>
      ) : (
        <p className="text-[13px] leading-relaxed text-ink-2">
          No saved Bounce trades have used this shape yet. Run a Bounce backtest and{' '}
          <span className="font-semibold text-brand">★ Save</span> it — this shape's win rate appears
          here automatically.
        </p>
      )}
    </div>
  )
}

function BounceStat({ label, value, tone, big }: { label: string; value: string; tone?: string; big?: boolean }) {
  return (
    <div>
      <div className={`tabular-nums ${big ? 'text-2xl font-bold' : 'text-lg font-semibold'} ${tone ?? 'text-ink'}`}>
        {value}
      </div>
      <div className="text-[11px] uppercase tracking-wider text-ink-muted">{label}</div>
    </div>
  )
}

// ---- shared bits -------------------------------------------------------------

// How the wicks/tails figure into a pattern, highlighted up front on the detail
// page: "key" (amber) = the tails define it, "bonus" (blue) = they strengthen it,
// "ignored" (muted) = the rule reads bodies only.
const SHADOW_META: Record<CandlePatternDef['shadow_role'], { label: string; color: string }> = {
  key: { label: 'Tails Are Key', color: '#fab219' },
  bonus: { label: 'Tails Add Strength', color: '#3987e5' },
  ignored: { label: 'Tails Don’t Matter', color: '#898781' },
}

function ShadowCallout({ role, note }: { role: CandlePatternDef['shadow_role']; note: string }) {
  const m = SHADOW_META[role]
  if (!note) return null
  return (
    <div
      className="flex items-start gap-3 rounded-xl border p-4"
      style={{ borderColor: `${m.color}55`, backgroundColor: `${m.color}12` }}
    >
      <span aria-hidden className="mt-0.5 text-xl leading-none">🕯️</span>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">Tails / Shadows</span>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
            style={{ backgroundColor: `${m.color}26`, color: m.color }}
          >
            {m.label}
          </span>
        </div>
        <p className="text-[13.5px] leading-relaxed text-ink-2">{note}</p>
      </div>
    </div>
  )
}

function BulletCard({ title, items, mono }: { title: string; items: string[]; mono?: boolean }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">{title}</h3>
      {mono ? (
        // Detector logic reads as code — each rule in its own monospace line with
        // a subtle accent rail, so the exact thresholds stand out and stay legible.
        <div className="space-y-1.5">
          {items.map((t, i) => (
            <code
              key={i}
              className="block rounded-md border border-hairline bg-surface px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-ink"
              style={{ borderLeft: `2px solid ${ACCENT}` }}
            >
              {t}
            </code>
          ))}
        </div>
      ) : (
        <ul className="space-y-1.5">
          {items.map((t, i) => (
            <li key={i} className="flex items-start gap-2 text-[13px] text-ink-2">
              {/* Dot nudged to the first line's optical centre so it stays aligned
                  with the text even when the item wraps to two lines. */}
              <span
                aria-hidden
                className="mt-[7px] h-1 w-1 shrink-0 rounded-full"
                style={{ backgroundColor: ACCENT }}
              />
              <span className="leading-relaxed">{t}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function FilterChip({
  active,
  onClick,
  tone,
  children,
}: {
  active: boolean
  onClick: () => void
  tone?: 'up' | 'down'
  children: React.ReactNode
}) {
  const activeCls =
    tone === 'up'
      ? 'border-up/50 bg-up/10 text-up'
      : tone === 'down'
        ? 'border-down/50 bg-down/10 text-down'
        : 'border-edge bg-surface text-ink'
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
        active ? activeCls : 'border-hairline text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

