import { useEffect, useMemo, useRef, useState } from 'react'
import { focusAnchor } from '../../lib/focusAnchor'
import { getHistoryQuota, getWatchlists, scanChartPatterns } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import { pushToast } from '../../lib/toast'
import type { Account, ChartPatternKey, HistoryQuota, PatternMatchRow, PatternScan, PatternStats } from '../../types'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { TradeChip } from '../orders/TradeChip'
import { PatternExplain, toOverlay } from './PatternExplain'
import { StatLine, TrackRecord, usePatternStats } from './PatternTrackRecord'
import { EdgeChip, FeatureChips, VARIANT_LABEL, matchEdge } from './PatternEdge'
import { BreakoutAlertButton } from './BreakoutAlertButton'
import { ErrorNote } from '../ui/ErrorNote'
import { Hint } from '../ui/Hint'
import { SkeletonBar } from '../ui/Skeleton'

/* The Pattern Screener: classic chart patterns (double bottoms, triangles,
 * flags) found on saved daily bars — backend services/chart_patterns.py
 * defines the shapes, services/pattern_screen.py runs the scan. */

type Meta = { key: ChartPatternKey; name: string; dir: 'bullish' | 'bearish'; blurb: string; path: string; guides: string[] }

// Each pattern's drawing (viewBox 0 0 120 56): the price path, plus dashed guides.
const PATTERNS: Meta[] = [
  {
    key: 'double_bottom', name: 'Double Bottom', dir: 'bullish',
    blurb: 'Two lows at the same price after a fall, then a break above the peak between them.',
    path: 'M4 6 L28 44 L50 22 L72 44 L94 18 L116 6', guides: ['M28 22 L116 22'],
  },
  {
    key: 'ascending_triangle', name: 'Ascending Triangle', dir: 'bullish',
    blurb: 'A flat ceiling tested again and again while each dip stops higher.',
    path: 'M4 48 L24 14 L38 40 L56 14 L70 30 L86 14 L98 22 L116 4', guides: ['M20 14 L104 14', 'M38 40 L98 22'],
  },
  {
    key: 'bull_flag', name: 'Bull Flag', dir: 'bullish',
    blurb: 'A sharp run up, then a short, tight pause that drifts sideways or down.',
    path: 'M4 52 L36 10 L46 20 L54 14 L66 24 L74 18 L84 26 L116 4', guides: ['M36 10 L84 20', 'M46 22 L84 30'],
  },
  {
    key: 'double_top', name: 'Double Top', dir: 'bearish',
    blurb: 'Two highs at the same price after a rise, then a break below the dip between them.',
    path: 'M4 50 L28 12 L50 34 L72 12 L94 38 L116 50', guides: ['M28 34 L116 34'],
  },
  {
    key: 'descending_triangle', name: 'Descending Triangle', dir: 'bearish',
    blurb: 'A flat floor tested again and again while each bounce stops lower.',
    path: 'M4 8 L24 42 L38 16 L56 42 L70 26 L86 42 L98 34 L116 52', guides: ['M20 42 L104 42', 'M38 16 L98 34'],
  },
  {
    key: 'bear_flag', name: 'Bear Flag', dir: 'bearish',
    blurb: 'A sharp drop, then a short, tight bounce that drifts sideways or up.',
    path: 'M4 4 L36 46 L46 36 L54 42 L66 32 L74 38 L84 30 L116 52', guides: ['M36 46 L84 36', 'M46 34 L84 26'],
  },
]
const META = Object.fromEntries(PATTERNS.map((p) => [p.key, p])) as Record<ChartPatternKey, Meta>
const tone = (dir: 'bullish' | 'bearish') => (dir === 'bullish' ? 'var(--color-up)' : 'var(--color-down)')

type Scope = 'saved' | 'watchlist' | 'screen'
type SortKey = 'best' | 'quality' | 'upside' | 'nearest'

export function PatternScreener({ account, screenCodes, focusCode }: { account: Account; screenCodes: string[]; focusCode?: string }) {
  const [picked, setPicked] = useLocalState<ChartPatternKey[]>('screener.patterns', PATTERNS.map((p) => p.key))
  const [statuses, setStatuses] = useLocalState<('breakout' | 'forming')[]>('screener.patternStatus', ['breakout', 'forming'])
  const [scope, setScope] = useLocalState<Scope>('screener.patternScope', 'saved')
  const [sortKey, setSortKey] = useState<SortKey>('best')
  const [scan, setScan] = useState<PatternScan | null>(null)
  const [scanFor, setScanFor] = useState<Scope | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [watch, setWatch] = useState<string[] | null>(null)
  const [quota, setQuota] = useState<HistoryQuota | null>(null)
  const [chart, setChart] = useState<StockChartTarget | null>(null)
  const { status: statStatus, stats, remeasure } = usePatternStats()

  useEffect(() => {
    getWatchlists()
      .then((gs) => setWatch([...new Set(gs.flatMap((g) => g.items.map((i) => i.code)))]))
      .catch(() => setWatch([]))
  }, [])

  const codesFor = (s: Scope): string[] | null => (s === 'saved' ? null : s === 'watchlist' ? watch ?? [] : screenCodes)

  const run = async (fetch = 0, s: Scope = scope) => {
    const codes = codesFor(s)
    if (codes && codes.length === 0) {
      setScan(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      // Every pattern is scanned (it costs the same); the picker filters the view,
      // so its counts stay meaningful while you toggle.
      const r = await scanChartPatterns({ codes, statuses: ['breakout', 'forming'], fetch })
      setScan(r)
      setScanFor(s)
      if (fetch && r.fetched.length) pushToast(`Downloaded ${r.fetched.length} chart${r.fetched.length === 1 ? '' : 's'}`, { tone: 'success' })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  // First visit (and a scope change): scan right away — saved bars, no quota.
  useEffect(() => {
    if (scope === 'watchlist' && watch === null) return
    void run(0, scope)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, watch === null, scope === 'screen' ? screenCodes.join() : ''])

  // Arrived from a Daily Review breakout task: show every pattern and status,
  // then scroll to that ticker's card (a filter must never hide it).
  useEffect(() => {
    if (!focusCode) return
    setPicked(PATTERNS.map((p) => p.key))
    setStatuses(['breakout', 'forming'])
    setScope('saved') // the task scanned saved bars; a screen/watchlist scope could leave it out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCode])
  const toldMissing = useRef<string | null>(null)
  useEffect(() => {
    if (!focusCode || !scan || busy || scanFor !== 'saved') return
    if (!scan.rows.some((r) => r.code === focusCode)) {
      // an older task: the breakout has aged out of the 5-session window
      if (toldMissing.current !== focusCode) {
        toldMissing.current = focusCode
        pushToast(`${displayCode(focusCode)} isn't listed now: its breakout is older than 5 sessions, or the pattern no longer holds.`, { timeout: 7000 })
      }
      return
    }
    return focusAnchor(`pat-${focusCode}`)
  }, [focusCode, scan, busy, scanFor])

  const missing = scan ? scan.no_data.length + scan.stale.length : 0
  useEffect(() => {
    if (missing > 0 && scope !== 'saved') getHistoryQuota().then(setQuota).catch(() => setQuota(null))
  }, [missing, scope])

  const rows = useMemo(() => {
    const list = (scan?.rows ?? []).filter((r) => picked.includes(r.pattern) && statuses.includes(r.status))
    if (sortKey === 'quality') return [...list].sort((a, b) => b.quality - a.quality)
    if (sortKey === 'upside') return [...list].sort((a, b) => Math.abs(b.upside_pct) - Math.abs(a.upside_pct))
    if (sortKey === 'nearest') return [...list].sort((a, b) => Math.abs(a.to_breakout_pct) - Math.abs(b.to_breakout_pct))
    return list
  }, [scan, picked, statuses, sortKey])

  const toggle = (k: ChartPatternKey) =>
    setPicked((p) => (p.includes(k) ? (p.length > 1 ? p.filter((x) => x !== k) : p) : [...p, k]))
  const pickDir = (d: 'all' | 'bullish' | 'bearish') =>
    setPicked(PATTERNS.filter((p) => d === 'all' || p.dir === d).map((p) => p.key))
  const dirNow = picked.length === PATTERNS.length ? 'all' : PATTERNS.filter((p) => picked.includes(p.key)).every((p) => p.dir === 'bullish') ? 'bullish' : PATTERNS.filter((p) => picked.includes(p.key)).every((p) => p.dir === 'bearish') ? 'bearish' : null
  const canFetch = quota ? Math.max(0, Math.min(40, missing, quota.remain - 20)) : 0

  // Quick Trade from a match: the pattern's levels, with the entry the edge
  // study measured best for a row like this (a retest limit, or the tighter
  // ATR stop) when the row qualifies for a verdict that actually makes money.
  const tradeFor = (r: PatternMatchRow): StockChartTarget['trade'] => {
    const bull = r.direction === 'bullish'
    const m = matchEdge(r, stats)
    const use = m && !m.loses_less ? m : null
    let entry = r.status === 'forming' ? r.breakout : r.last
    let stop = r.stop
    let how = r.status === 'forming' ? 'entry at the breakout' : 'entry at the last close'
    if (use?.variant === 'retest' && r.status === 'breakout') {
      entry = r.breakout
      how = 'measured best: a limit on the retest of the breakout'
    } else if (use?.variant === 'tight') {
      const t = bull ? r.last - 1.5 * r.atr : r.last + 1.5 * r.atr
      stop = bull ? Math.max(r.stop, t) : Math.min(r.stop, t)
      how = 'measured best: a 1.5×ATR stop'
    }
    return {
      code: r.code,
      side: bull ? 'BUY' : 'SELL',
      source: 'screener',
      lastPrice: r.last,
      plan: { long: bull, entry: Math.round(entry * 100) / 100, stop: Math.round(stop * 100) / 100, target: r.target },
      context: `the ${r.name} (${how})`,
    }
  }

  const openChart = (r: PatternMatchRow) =>
    setChart({
      code: r.code,
      subtitle: `${r.name} · ${r.status === 'breakout' ? (r.retest ? 'retesting the breakout' : `broke out ${r.breakout_date}`) : 'forming'} · breakout ${r.breakout} · target ${r.target} · stop ${r.stop}`,
      pattern: toOverlay(r),
      trade: tradeFor(r),
      note: <PatternExplain r={r} stat={stats?.patterns[r.pattern]} edgeMin={stats?.edge_min ?? 5} />,
    })

  return (
    <div className="space-y-4">
      {/* ── pattern picker ── */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">Patterns</h3>
          <Seg
            value={dirNow ?? ''}
            onChange={(v) => pickDir(v as 'all' | 'bullish' | 'bearish')}
            options={[['all', 'All'], ['bullish', 'Bullish'], ['bearish', 'Bearish']]}
          />
          <span className="text-[11px] text-ink-muted">Tap to include or leave out</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {PATTERNS.map((p, i) => {
            const on = picked.includes(p.key)
            const n = scan?.counts[p.key] ?? null
            const c = tone(p.dir)
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => toggle(p.key)}
                aria-pressed={on}
                title={p.blurb}
                className={`ui-rise ui-lift group relative cursor-pointer overflow-hidden rounded-2xl border p-2.5 text-left transition ${on ? '' : 'opacity-55 saturate-50 hover:opacity-90'}`}
                style={{
                  animationDelay: `${i * 45}ms`,
                  borderColor: on ? `color-mix(in srgb, ${c} 55%, transparent)` : 'var(--color-hairline)',
                  background: on
                    ? `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${c} 18%, transparent), transparent 60%), var(--color-surface)`
                    : 'var(--color-surface)',
                }}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="truncate text-[12.5px] font-semibold text-ink">{p.name}</span>
                  {n != null && (
                    <span className="rounded-full px-1.5 text-[11px] font-bold tabular-nums" style={{ color: c, background: `color-mix(in srgb, ${c} 16%, transparent)` }}>
                      {n}
                    </span>
                  )}
                </span>
                <svg viewBox="0 0 120 56" className="mt-1.5 h-12 w-full" fill="none" aria-hidden>
                  {p.guides.map((g) => (
                    <path key={g} d={g} stroke="var(--color-ink-muted)" strokeWidth={1.2} strokeDasharray="3 3" opacity={0.6} />
                  ))}
                  <path d={p.path} stroke={c} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" className="scr-draw" style={{ ['--len' as string]: 260, animationDelay: `${150 + i * 60}ms` }} />
                </svg>
                <span className="mt-1 block text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: c }}>
                  {p.dir === 'bullish' ? '▲ Bullish' : '▼ Bearish'}
                </span>
                <StatLine s={stats?.patterns[p.key]} edgeMin={stats?.edge_min ?? 5} />
              </button>
            )
          })}
        </div>
      </section>

      <TrackRecord status={statStatus} onRemeasure={remeasure} />

      {/* ── scope + filters ── */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-hairline bg-surface/70 px-3 py-2.5 backdrop-blur sm:px-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Scan</span>
        <Seg
          value={scope}
          onChange={(v) => setScope(v as Scope)}
          options={[
            ['saved', 'Saved Charts'],
            ['watchlist', `Watchlist${watch ? ` (${watch.length})` : ''}`],
            ['screen', `Screen Results${screenCodes.length ? ` (${screenCodes.length})` : ''}`],
          ]}
          disabled={screenCodes.length ? [] : ['screen']}
        />
        <span className="ml-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Show</span>
        {(['breakout', 'forming'] as const).map((s) => {
          const on = statuses.includes(s)
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => setStatuses((cur) => (on ? (cur.length > 1 ? cur.filter((x) => x !== s) : cur) : [...cur, s]))}
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${on ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:text-ink-2'}`}
            >
              {s === 'breakout' ? 'Breakouts' : 'Forming'}
            </button>
          )
        })}
        <span className="ml-auto flex items-center gap-2">
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort patterns"
            className="rounded-lg border border-hairline bg-page py-1 pl-2.5 text-xs text-ink-2"
          >
            <option value="best">Best First</option>
            <option value="quality">Cleanest Shape</option>
            <option value="upside">Biggest Move</option>
            <option value="nearest">Nearest Breakout</option>
          </select>
          <button
            type="button"
            onClick={() => void run(0)}
            disabled={busy}
            className="scr-sheen relative cursor-pointer overflow-hidden rounded-lg bg-gradient-to-r from-brand to-[color-mix(in_srgb,var(--color-brand)_60%,#8b5cf6)] px-4 py-1.5 text-sm font-bold text-on-brand shadow-[0_6px_20px_-8px_var(--color-brand)] transition hover:brightness-110 disabled:opacity-60"
          >
            {busy ? 'Scanning…' : 'Rescan'}
          </button>
        </span>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {/* ── results ── */}
      <section className="space-y-2">
        <div className="relative flex flex-wrap items-baseline gap-x-3 gap-y-1 overflow-hidden">
          <h3 className="text-sm font-semibold text-ink">
            {busy ? 'Reading charts…' : `${rows.length} pattern${rows.length === 1 ? '' : 's'}`}
          </h3>
          {scan && !busy && (
            <span className="text-[11.5px] text-ink-muted">
              across {scan.checked.toLocaleString()} chart{scan.checked === 1 ? '' : 's'} · daily bars · breakouts within the last 5 sessions
            </span>
          )}
          {busy && <span className="scr-sweep absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-brand to-transparent" />}
        </div>

        {busy && !scan && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <SkeletonBar key={i} className="h-[17rem] w-full rounded-2xl" />
            ))}
          </div>
        )}
        {scan && rows.length === 0 && !busy && (
          <p className="rounded-2xl border border-dashed border-hairline px-4 py-10 text-center text-sm text-ink-muted">
            None of the picked patterns right now. Try Forming as well, more patterns, or a wider scan.
          </p>
        )}
        <div className={`grid gap-3 sm:grid-cols-2 xl:grid-cols-3 ${busy ? 'opacity-60' : ''}`}>
          {rows.map((r, i) => (
            <PatternCard key={`${r.code}-${r.pattern}`} r={r} i={i} account={account} onChart={() => openChart(r)} stats={stats} />
          ))}
        </div>

        {scan && missing > 0 && !busy && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface px-3 py-2 text-[12px] text-ink-muted">
            <span>
              {missing} ticker{missing === 1 ? ' has' : 's have'} no fresh daily bars saved, so {missing === 1 ? 'it was' : 'they were'} skipped.
            </span>
            {scope !== 'saved' && canFetch > 0 && (
              <button
                type="button"
                onClick={() => void run(canFetch)}
                className="cursor-pointer rounded-full border border-brand/50 px-2.5 py-0.5 font-semibold text-brand hover:bg-brand/10"
                title={`Downloads daily history for up to ${canFetch} of them (moomoo allows ${quota?.total ?? 300} new stocks a month; ${quota?.remain ?? '?'} left, 20 are always kept back)`}
              >
                Download {canFetch} &amp; Rescan
              </button>
            )}
            {scope !== 'saved' && quota && canFetch === 0 && <span>· the monthly download allowance is nearly used up ({quota.remain} left).</span>}
          </div>
        )}
        <Hint>
          Found on daily candles the app already keeps, so a scan is instant and spends no moomoo quota. Forming = the shape
          is complete and price sits between it and the breakout level; Breakout = a close through that level within the last
          5 sessions. Target is the classic measured move (the pattern&apos;s height again); stop is where the pattern is
          wrong. Shapes are strict on purpose. A setup to research, not a signal: check volume, the market and the chart first.
        </Hint>
      </section>

      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}

// ---- pieces -----------------------------------------------------------------

function Seg({
  value,
  onChange,
  options,
  disabled = [],
}: {
  value: string
  onChange: (v: string) => void
  options: [string, string][]
  disabled?: string[]
}) {
  return (
    <span className="inline-flex flex-wrap rounded-full border border-hairline bg-page p-0.5 text-[11.5px]">
      {options.map(([v, l]) => {
        const on = v === value
        const off = disabled.includes(v)
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            disabled={off}
            onClick={() => onChange(v)}
            className={`cursor-pointer whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold transition disabled:cursor-not-allowed disabled:opacity-35 ${
              on ? 'bg-edge text-ink shadow-sm' : 'text-ink-muted hover:text-ink-2'
            }`}
          >
            {l}
          </button>
        )
      })}
    </span>
  )
}

function PatternCard({ r, i, account, onChart, stats }: { r: PatternMatchRow; i: number; account: Account; onChart: () => void; stats: PatternStats | null }) {
  const edge = matchEdge(r, stats)
  const meta = META[r.pattern]
  const c = tone(r.direction)
  const bull = r.direction === 'bullish'
  const rr = r.risk_pct ? Math.abs(r.upside_pct / r.risk_pct) : null
  const badge =
    r.status === 'breakout'
      ? r.retest
        ? { text: 'Retesting', cls: 'border-warn/50 bg-warn/10 text-warn' }
        : { text: bull ? 'Breakout ▲' : 'Breakdown ▼', cls: bull ? 'border-up/50 bg-up/15 text-up' : 'border-down/50 bg-down/15 text-down' }
      : { text: `Forming · ${Math.abs(r.to_breakout_pct).toFixed(1)}% away`, cls: 'border-edge bg-page text-ink-2' }
  return (
    <article
      id={`pat-${r.code}`}
      className="ui-rise ui-lift group relative flex flex-col overflow-hidden rounded-2xl border border-hairline bg-surface"
      style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-70" style={{ background: `radial-gradient(80% 100% at 0% 0%, color-mix(in srgb, ${c} 20%, transparent), transparent 70%)` }} />
      <header className="relative flex items-center gap-2.5 px-3.5 pt-3">
        <a href={stockHref(r.code, account)} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[11px] font-black text-ink" style={{ background: `color-mix(in srgb, ${c} 22%, var(--color-page))` }}>
          {displayCode(r.code).slice(0, 4)}
        </a>
        <div className="min-w-0 flex-1">
          <a href={stockHref(r.code, account)} className="block truncate text-[15px] font-bold leading-tight text-ink ticker-link">
            {displayCode(r.code)}
          </a>
          <span className="block truncate text-[11.5px] font-semibold" style={{ color: c }}>
            {meta?.name ?? r.name}
          </span>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${badge.cls}`}>{badge.text}</span>
      </header>

      <div className="relative mt-1 px-1.5">
        <MiniPatternChart r={r} color={c} />
      </div>

      <dl className="relative grid grid-cols-4 gap-px border-y border-hairline bg-hairline text-center">
        <Stat label={bull ? 'Breakout' : 'Breakdown'} value={r.breakout} sub={r.status === 'forming' ? `${r.to_breakout_pct > 0 ? '+' : ''}${r.to_breakout_pct.toFixed(1)}%` : r.breakout_date?.slice(5) ?? ''} />
        <Stat label="Target" value={r.target} sub={`${r.upside_pct > 0 ? '+' : ''}${r.upside_pct}%`} subColor={c} />
        <Stat label="Stop" value={r.stop} sub={`${r.risk_pct > 0 ? '+' : ''}${r.risk_pct}%`} subColor="var(--color-ink-muted)" />
        <Stat label="Reward:Risk" value={rr != null ? `${rr.toFixed(1)}×` : '—'} sub={`Shape ${r.quality}`} />
      </dl>

      <div className="relative flex flex-wrap items-center gap-1 px-3.5 pt-2">
        <FeatureChips r={r} />
        {edge && <EdgeChip m={edge} sliceLabel={stats?.edge_slices?.[edge.slice]} />}
        {edge && !edge.loses_less && edge.variant !== 'close' && (
          <span className="text-[10.5px] text-ink-muted">{VARIANT_LABEL[edge.variant]}</span>
        )}
      </div>

      <footer className="relative flex items-center gap-2 px-3.5 py-2.5">
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-muted" title={r.note}>
          {r.note}
        </span>
        <button type="button" onClick={onChart} className="shrink-0 cursor-pointer rounded-lg border border-edge px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:border-brand/60 hover:text-ink">
          Chart
        </button>
        <BreakoutAlertButton r={r} />
        <TradeChip
          code={r.code}
          source="screener"
          lastPrice={r.last}
          plan={{ long: bull, entry: r.status === 'forming' ? r.breakout : r.last, stop: r.stop, target: r.target }}
        />
      </footer>
    </article>
  )
}

function Stat({ label, value, sub, subColor }: { label: string; value: number | string; sub: string; subColor?: string }) {
  return (
    <div className="bg-surface px-1 py-1.5">
      <dt className="text-[9.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</dt>
      <dd className="text-[12.5px] font-bold tabular-nums text-ink">{typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: value >= 100 ? 1 : 2 }) : value}</dd>
      <dd className="text-[10.5px] font-semibold tabular-nums" style={{ color: subColor ?? 'var(--color-ink-muted)' }}>
        {sub}
      </dd>
    </div>
  )
}

/** The pattern on its own candles: from a little before it began to today, with
 *  its key points, its lines, and the breakout / target / stop levels. */
function MiniPatternChart({ r, color }: { r: PatternMatchRow; color: string }) {
  const W = 320
  const H = 132
  const pad = { l: 4, r: 44, t: 10, b: 10 }
  const startIdx = Math.max(0, r.bars.findIndex((b) => b[0] >= r.start) - 8)
  const bars = r.bars.slice(startIdx)
  const idx = new Map(bars.map((b, k) => [b[0], k]))
  const lo0 = Math.min(...bars.map((b) => b[3]), r.stop)
  const hi0 = Math.max(...bars.map((b) => b[2]), r.breakout)
  // the target joins the scale only while it doesn't flatten the candles
  const span = hi0 - lo0
  const lo = Math.min(lo0, r.target >= lo0 - span * 0.45 ? r.target : lo0)
  const hi = Math.max(hi0, r.target <= hi0 + span * 0.45 ? r.target : hi0)
  const x = (k: number) => pad.l + (k + 0.5) * ((W - pad.l - pad.r) / bars.length)
  const y = (p: number) => pad.t + (1 - (p - lo) / (hi - lo || 1)) * (H - pad.t - pad.b)
  const bw = Math.max(1, ((W - pad.l - pad.r) / bars.length) * 0.62)
  const xd = (d: string) => x(idx.get(d) ?? (d < bars[0][0] ? 0 : bars.length - 1))
  // the three level tags, nudged apart so close levels don't print on top of each other
  const tagY = (() => {
    const ls = [
      ['Stop', r.stop],
      ['Target', r.target],
      ['Break', r.breakout],
    ].map(([k, p]) => ({ k: k as string, y: Math.max(pad.t, Math.min(H - pad.b, y(p as number))) }))
    ls.sort((a, b) => a.y - b.y)
    for (let k = 1; k < ls.length; k++) if (ls[k].y - ls[k - 1].y < 14) ls[k].y = ls[k - 1].y + 14
    const over = ls[ls.length - 1].y - (H - 4)
    if (over > 0) for (const l of ls) l.y -= over
    return Object.fromEntries(ls.map((l) => [l.k, l.y]))
  })()
  const lvl = (p: number, stroke: string, label: string, dash = '4 3') => {
    const yy = Math.max(pad.t, Math.min(H - pad.b, y(p)))
    const ty = tagY[label] ?? yy
    const off = p < lo || p > hi
    return (
      <g key={label}>
        <line x1={pad.l} x2={W - pad.r + 2} y1={yy} y2={yy} stroke={stroke} strokeWidth={1} strokeDasharray={dash} opacity={0.85} />
        <rect x={W - pad.r + 3} y={ty - 7} width={pad.r - 4} height={14} rx={4} fill={stroke} opacity={0.18} />
        <text x={W - pad.r / 2 + 1} y={ty + 3.5} textAnchor="middle" fontSize={9} fontWeight={700} fill={stroke}>
          {off ? (p > hi ? '↑ ' : '↓ ') : ''}
          {label}
        </text>
      </g>
    )
  }
  const pathD = r.points.map((p, k) => `${k ? 'L' : 'M'}${xd(p.d).toFixed(1)} ${y(p.p).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[8.5rem] w-full" role="img" aria-label={`${r.name} on ${r.code}`}>
      {bars.map((b, k) => {
        const up = b[4] >= b[1]
        const col = up ? 'var(--color-up)' : 'var(--color-down)'
        return (
          <g key={b[0]} opacity={0.75}>
            <line x1={x(k)} x2={x(k)} y1={y(b[2])} y2={y(b[3])} stroke={col} strokeWidth={0.8} />
            <rect x={x(k) - bw / 2} width={bw} y={y(Math.max(b[1], b[4]))} height={Math.max(0.8, Math.abs(y(b[1]) - y(b[4])))} fill={col} rx={0.5} />
          </g>
        )
      })}
      {r.lines
        .filter((l) => l.kind === 'trend')
        .map((l) => (
          <line key={l.d0 + l.d1} x1={xd(l.d0)} y1={y(l.p0)} x2={xd(l.d1)} y2={y(l.p1)} stroke={color} strokeWidth={1.4} strokeDasharray="5 3" opacity={0.9} />
        ))}
      {lvl(r.stop, 'var(--color-ink-muted)', 'Stop', '2 3')}
      {lvl(r.target, color, 'Target')}
      {lvl(r.breakout, 'var(--color-brand)', 'Break', '6 3')}
      {r.points.length > 1 && (
        <path d={pathD} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" className="scr-draw" style={{ ['--len' as string]: 700 }} opacity={0.95} />
      )}
      {r.points.map((p) => (
        <g key={p.d + p.label}>
          <circle cx={xd(p.d)} cy={y(p.p)} r={3.4} fill="var(--color-surface)" stroke={color} strokeWidth={1.8} />
        </g>
      ))}
      <circle cx={x(bars.length - 1)} cy={y(r.last)} r={3} fill="var(--color-brand)" className="scr-pulse" />
    </svg>
  )
}
