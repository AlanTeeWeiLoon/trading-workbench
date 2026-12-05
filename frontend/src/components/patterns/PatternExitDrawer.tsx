import { useMemo, useState } from 'react'
import {
  useCandleExitSet,
  setCandleExitSet,
  saveCandleExitPreset,
  deleteCandleExitPreset,
  applyCandleExitPreset,
} from '../../lib/candleExitSetStore'
import { useScrollLock } from '../../hooks/useScrollLock'
import { useConfirm } from '../ui/ConfirmDialog'
import { Hint } from '../ui/Hint'
import type { CandlePatternDef, PatternExitQuality } from '../../types'

// A sliding drawer to choose which candlestick patterns are enabled for the
// backtest's "exit on bearish pattern" rule. The selection is the shared,
// backend-persisted ACTIVE set (candleExitSetStore); a library of NAMED presets
// ("Top 5 Bearish", "Favorites") can be saved from / loaded into it. A
// bullish/bearish filter helps build the right list — a LONG book exits on
// BEARISH patterns, a SHORT book on BULLISH ones. When per-pattern exit-quality
// scores are supplied (measured over the current backtest setup), each row shows
// its good-exit rate so the choice is data-driven.

const GOOD = '#0ca30c'
const BAD = '#d03b3b'

type DirFilter = 'all' | 'bullish' | 'bearish'

function goodTone(rate: number | null): string {
  if (rate == null) return 'text-ink-muted'
  if (rate >= 0.6) return 'text-up'
  if (rate >= 0.45) return 'text-warn'
  return 'text-down'
}

export function PatternExitDrawer({
  open,
  onClose,
  patterns,
  quality,
  qualityLoading,
  qualityHint,
  onMeasure,
  defaultDir = 'bearish',
}: {
  open: boolean
  onClose: () => void
  patterns: CandlePatternDef[]
  quality?: PatternExitQuality[] | null
  qualityLoading?: boolean
  qualityHint?: React.ReactNode
  onMeasure?: () => void
  /** Which side to filter to on open — bearish for a long book (default). */
  defaultDir?: DirFilter
}) {
  useScrollLock(open)
  const confirm = useConfirm()
  const { patterns: selected, presets } = useCandleExitSet()
  const sel = useMemo(() => new Set(selected), [selected])
  const qByKey = useMemo(() => new Map((quality ?? []).map((q) => [q.key, q])), [quality])

  const [dir, setDir] = useState<DirFilter>(defaultDir)
  const [savingName, setSavingName] = useState<string | null>(null) // null = not saving

  const shown = useMemo(() => {
    const list = patterns.filter((p) => dir === 'all' || p.direction === dir)
    if (quality && quality.length) {
      return [...list].sort((a, b) => {
        const ra = qByKey.get(a.key)?.good_rate ?? -1
        const rb = qByKey.get(b.key)?.good_rate ?? -1
        if (rb !== ra) return rb - ra
        return (qByKey.get(b.key)?.signals ?? 0) - (qByKey.get(a.key)?.signals ?? 0)
      })
    }
    return list
  }, [patterns, dir, quality, qByKey])

  const toggle = (key: string) => {
    const next = new Set(sel)
    next.has(key) ? next.delete(key) : next.add(key)
    setCandleExitSet([...next])
  }

  const DIR_TABS: { k: DirFilter; label: string }[] = [
    { k: 'bearish', label: '🔴 Bearish' },
    { k: 'bullish', label: '🟢 Bullish' },
    { k: 'all', label: 'All' },
  ]

  return (
    <div className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/40 transition-opacity ${open ? 'opacity-100' : 'opacity-0'}`}
      />
      <div
        className={`absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-page shadow-2xl transition-transform duration-200 ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Exit Patterns</h3>
            <p className="text-[11.5px] text-ink-muted">
              Close a trade early on a reversal. {sel.size === 0 ? 'All opposing patterns' : `${sel.size} selected`}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-edge px-2.5 py-1 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            Done
          </button>
        </div>

        {/* Presets library */}
        <div className="border-b border-hairline/70 px-4 py-2.5">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Presets</span>
            {savingName === null ? (
              <button
                type="button"
                onClick={() => setSavingName('')}
                className="ml-auto cursor-pointer rounded-md border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
              >
                ＋ Save current
              </button>
            ) : (
              <form
                className="ml-auto flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (savingName.trim()) {
                    saveCandleExitPreset(savingName)
                    setSavingName(null)
                  }
                }}
              >
                <input
                  autoFocus
                  value={savingName}
                  onChange={(e) => setSavingName(e.target.value)}
                  placeholder="e.g. Top 5 Bearish"
                  className="w-32 rounded-md border border-hairline bg-surface px-2 py-0.5 text-[11px] text-ink focus:border-edge focus:outline-none"
                />
                <button type="submit" className="cursor-pointer rounded-md border border-brand bg-brand/10 px-2 py-0.5 text-[11px] font-semibold text-brand">
                  Save
                </button>
                <button type="button" onClick={() => setSavingName(null)} className="cursor-pointer px-1 text-[11px] text-ink-muted hover:text-ink">
                  ✕
                </button>
              </form>
            )}
          </div>
          {presets.length === 0 ? (
            <p className="text-[11px] text-ink-muted">
              No saved sets yet. Tick patterns below, then <span className="font-semibold">Save current</span> as e.g. “Top 5 Bearish”.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <span
                  key={p.name}
                  className="group inline-flex items-center gap-1 rounded-full border border-hairline bg-surface pl-2.5 pr-1 py-0.5 text-[11.5px] text-ink-2"
                >
                  <button
                    type="button"
                    onClick={() => applyCandleExitPreset(p.name)}
                    title={`Load "${p.name}" (${p.patterns.length || 'all'}) into the active set`}
                    className="cursor-pointer font-semibold hover:text-ink"
                  >
                    {p.name}{' '}
                    <span className="tabular-nums font-normal text-ink-muted">{p.patterns.length || 'all'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Delete Preset',
                          message: (
                            <>
                              Delete the saved exit-pattern set{' '}
                              <span className="font-semibold text-ink">“{p.name}”</span>? Your
                              currently selected patterns won’t change — only this saved set is
                              removed.
                            </>
                          ),
                          confirmLabel: 'Delete',
                          tone: 'danger',
                        })
                      ) {
                        deleteCandleExitPreset(p.name)
                      }
                    }}
                    title="Delete this preset"
                    className="cursor-pointer rounded-full px-1 text-ink-muted hover:text-down"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Direction filter + measure */}
        <div className="flex items-center gap-2 border-b border-hairline/70 px-4 py-2.5">
          <div className="flex rounded-lg border border-hairline p-0.5">
            {DIR_TABS.map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setDir(t.k)}
                className={`cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-semibold transition ${
                  dir === t.k ? 'bg-brand/15 text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {onMeasure && (
            <button
              type="button"
              onClick={onMeasure}
              disabled={qualityLoading}
              className="ml-auto shrink-0 cursor-pointer rounded-lg border border-edge px-2.5 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              ↻ Measure
            </button>
          )}
        </div>
        <div className="px-4 py-1.5 text-[11px] text-ink-muted">
          {qualityLoading ? 'Measuring good-exit rate on the current setup…' : qualityHint}
        </div>

        {/* How the per-pattern win rate is measured — help-gated so the drawer
            stays terse when Help is off (the footer keeps the one-line legend). */}
        <Hint as="div" className="border-y border-hairline/70 bg-surface/40 px-4 py-2.5 leading-relaxed">
          <span className="font-semibold text-ink-2">How Good% is measured.</span> Like a
          strategy win rate — by number of <span className="font-semibold">signals</span>,
          accumulated over every backtest run. One <span className="font-semibold">signal</span> =
          a trade that ran past <span className="font-semibold">+1R</span> and then printed this
          pattern as an opposing reversal. It's a <span className="font-semibold text-up">good</span>{' '}
          exit if closing on that bar (in R) beats holding the trade to its real exit — the trade
          later gave the gain back toward breakeven/stop instead of reaching target; a{' '}
          <span className="font-semibold text-down">bad</span> exit if holding did better; and
          neutral if the two are within <span className="tabular-nums">0.05R</span>.{' '}
          <span className="font-semibold">Good% = good ÷ all signals</span> (neutrals stay in the
          denominator), and <span className="font-semibold">avg R</span> is the mean R saved vs
          holding. Re-running the same trade doesn't double-count.
        </Hint>

        {/* "all opposing" reset */}
        <button
          type="button"
          onClick={() => setCandleExitSet([])}
          className={`flex items-center gap-2.5 border-y border-hairline/70 px-4 py-2.5 text-left text-[13px] ${
            sel.size === 0 ? 'bg-brand/5' : ''
          }`}
        >
          <span
            className={`flex h-4 w-4 items-center justify-center rounded border ${
              sel.size === 0 ? 'border-brand bg-brand text-on-brand' : 'border-edge'
            }`}
          >
            {sel.size === 0 ? '✓' : ''}
          </span>
          <span className="font-medium text-ink-2">All opposing patterns</span>
          <span className="ml-auto text-[11px] text-ink-muted">react to every reversal</span>
        </button>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul>
            {shown.map((p) => {
              const q = qByKey.get(p.key)
              const on = sel.has(p.key)
              return (
                <li key={p.key}>
                  <div
                    className={`flex cursor-pointer items-center gap-2.5 border-b border-hairline/50 px-4 py-2.5 transition hover:bg-surface ${
                      on ? 'bg-surface' : ''
                    }`}
                    onClick={() => toggle(p.key)}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                        on ? 'border-brand bg-brand text-on-brand' : 'border-edge'
                      }`}
                    >
                      {on ? '✓' : ''}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: p.direction === 'bearish' ? BAD : GOOD }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-ink">{p.name_en}</span>
                        <a
                          href={`#/learn/patterns/${p.key}`}
                          onClick={(e) => e.stopPropagation()}
                          className="shrink-0 text-[11px] text-ink-muted hover:text-ink hover:underline"
                          title="Open in the Learn pattern library"
                        >
                          ↗
                        </a>
                      </div>
                      <div className="truncate text-[11px] text-ink-muted">{p.name_zh}</div>
                    </div>
                    {q ? (
                      <div className="shrink-0 text-right">
                        <div className={`text-[13px] font-bold tabular-nums ${goodTone(q.good_rate)}`}>
                          {q.good_rate != null ? `${Math.round(q.good_rate * 100)}%` : '—'}
                        </div>
                        <div className="text-[10px] text-ink-muted tabular-nums">
                          {q.signals} sig
                          {q.avg_r_saved != null && (
                            <span className={q.avg_r_saved >= 0 ? 'text-up' : 'text-down'}>
                              {' '}· {q.avg_r_saved >= 0 ? '+' : ''}
                              {q.avg_r_saved.toFixed(2)}R
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      quality && <span className="shrink-0 text-[10px] text-ink-muted">no signal</span>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="border-t border-hairline px-4 py-2.5 text-[11px] text-ink-muted">
          <span className="font-semibold text-up">Good%</span> = how often exiting on the pattern beat
          holding (price then decayed to breakeven/stop rather than reaching the target), by number of
          signals. A <span className="font-semibold text-down">long</span> exits on
          <span className="font-semibold"> bearish</span> patterns, a short on
          <span className="font-semibold"> bullish</span>.
        </div>
      </div>
    </div>
  )
}
