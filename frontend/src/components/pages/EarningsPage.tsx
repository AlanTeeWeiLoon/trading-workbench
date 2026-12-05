import { useEffect, useRef, useState } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { getEarningsWeek } from '../../api/client'
import { ResultsBoard } from '../earnings/ResultsBoard'
import { usePersistentState } from '../../hooks/usePersistentState'
import type { Account, EarningsCalItem, EarningsDay, EarningsWeek } from '../../types'
import { EarningsDetailDrawer } from '../earnings/EarningsDetailDrawer'
import { BeatDots, pctFrac, saneSurprise } from '../earnings/verdict'
import { Hint } from '../ui/Hint'
import { InfoTip } from '../ui/Tooltip'
import { TickerLogo } from '../ui/TickerLogo'

// ---- local date helpers (avoid toISOString's UTC shift in UTC+8) ----
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const addDays = (s: string, n: number) => {
  const d = parse(s)
  d.setDate(d.getDate() + n)
  return iso(d)
}
const mondayOf = (d: Date) => {
  const x = new Date(d)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)) // 0 = Monday
  return iso(x)
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const md = (s: string) => {
  const d = parse(s)
  return `${MON[d.getMonth()]} ${d.getDate()}`
}
const rangeLabel = (a: string, b: string) => {
  const da = parse(a)
  const db = parse(b)
  const yr = db.getFullYear()
  return `${md(a)} – ${md(b)}, ${yr}${da.getFullYear() !== db.getFullYear() ? ` (${da.getFullYear()})` : ''}`
}

const hasItems = (d: EarningsDay) => d.before.length + d.after.length + d.regular.length > 0

/** One stock's earnings, as a clickable chip. Left accent: held (amber) /
 *  watched (blue) / notable (grey). Released → beat dots + surprise; upcoming →
 *  the consensus EPS estimate. */
function EarnChip({ item, onPick }: { item: EarningsCalItem; onPick: (i: EarningsCalItem) => void }) {
  const accent = item.held ? 'var(--color-brand)' : item.watched ? '#3987e5' : '#383835'
  return (
    <button
      type="button"
      onClick={() => onPick(item)}
      title={item.name ?? item.symbol}
      style={{ borderLeftColor: accent }}
      className="ui-lift flex w-full items-center gap-1.5 rounded-lg border border-hairline border-l-[3px] bg-page/60 px-2 py-1.5 text-left hover:border-edge"
    >
      <TickerLogo symbol={item.symbol} size={18} />
      <span className="text-[13px] font-bold text-ink">{item.symbol}</span>
      {item.held && (
        <span title="Held" className="text-[10px] text-brand">
          ★
        </span>
      )}
      <span className="ml-auto flex items-center gap-1.5 whitespace-nowrap">
        {item.released ? (
          <>
            <BeatDots eps={item.eps_beat} rev={item.revenue_beat} />
            {saneSurprise(item.eps_surprise_pct, item.eps_predict) != null && (
              <span className={`text-[11px] font-semibold ${item.eps_beat ? 'text-up' : 'text-down'}`}>
                {pctFrac(item.eps_surprise_pct, 0)}
              </span>
            )}
          </>
        ) : (
          <span className="text-[10.5px] text-ink-muted">
            {item.eps_predict != null ? (
              `est ${item.eps_predict.toFixed(2)}`
            ) : (
              <span title="No consensus EPS estimate yet">⏳</span>
            )}
          </span>
        )}
      </span>
    </button>
  )
}

function DayColumn({
  day,
  today,
  onPick,
}: {
  day: EarningsDay
  today: string
  onPick: (i: EarningsCalItem) => void
}) {
  const isToday = day.date === today
  const groups = [
    { key: 'before', label: '🌅 Before Open', items: day.before, tip: 'Usually 6:00–9:30am ET · 7:00–10:30pm SGT the same day' },
    { key: 'regular', label: '❔ Time TBA', items: day.regular, tip: "moomoo hasn't confirmed before open or after close (or it reports outside US hours, e.g. Tokyo-listed banks) · check the company's IR page" },
    { key: 'after', label: '🌙 After Close', items: day.after, tip: 'Usually 4:00–5:00pm ET · 5:00–6:00am SGT the next day' },
  ] as const
  return (
    <div
      className={`flex min-w-0 flex-col rounded-xl border bg-surface/50 ${
        isToday ? 'border-brand/50 ring-1 ring-brand/20' : 'border-hairline'
      }`}
    >
      <div
        className={`flex items-baseline justify-between rounded-t-xl px-2.5 py-2 ${
          isToday ? 'bg-brand/10' : 'bg-black/20'
        }`}
      >
        <span className="text-[11px] font-bold uppercase tracking-wider text-ink-2">{day.weekday}</span>
        <span className="text-[11px] text-ink-muted">{md(day.date)}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-2">
        {!hasItems(day) ? (
          <span className="py-3 text-center text-[11px] text-ink-muted">—</span>
        ) : (
          groups.map(
            (g) =>
              g.items.length > 0 && (
                <section key={g.key} className="space-y-1">
                  <div title={g.tip} className="cursor-help px-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                    {g.label}
                  </div>
                  {g.items.map((it) => (
                    <EarnChip key={it.code} item={it} onPick={onPick} />
                  ))}
                </section>
              ),
          )
        )}
      </div>
    </div>
  )
}

function ScopeChip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition ${
        active ? 'border-brand/60 bg-brand/10 text-brand' : 'border-hairline text-ink-muted hover:text-ink-2'
      }`}
    >
      {children}
    </button>
  )
}

/** Earnings — a weekly board of the account's watched/held names (plus notable
 *  mega-caps) reporting that week: release timing, beat/miss verdict once
 *  reported, and a click-through to the full earnings detail. Swipe or use the
 *  arrows / ←→ keys to change week. */
export function EarningsPage({ account }: { account: Account }) {
  const thisMonday = mondayOf(new Date())
  const today = iso(new Date())
  const [weekStart, setWeekStart] = useState(thisMonday)
  const [wl, setWl] = usePersistentState('earnings.wl', true)
  const [ho, setHo] = usePersistentState('earnings.ho', true)
  const [notable, setNotable] = usePersistentState('earnings.notable', true)
  const [picked, setPicked] = useState<EarningsCalItem | null>(null)

  const lists = [wl ? 'watchlist' : '', ho ? 'position' : ''].filter(Boolean).join(',')
  const key = `${weekStart}|${lists}|${notable}`

  const cache = useRef<Map<string, EarningsWeek>>(new Map())
  const [week, setWeek] = useState<EarningsWeek | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const cached = cache.current.get(key)
    if (cached) setWeek(cached)
    else setLoading(true)
    setError(null)
    getEarningsWeek(weekStart, lists, notable)
      .then((w) => {
        cache.current.set(key, w)
        if (alive) setWeek(w)
        // prefetch neighbours so swiping is instant
        for (const s of [addDays(weekStart, 7), addDays(weekStart, -7)]) {
          const k2 = `${s}|${lists}|${notable}`
          if (!cache.current.has(k2))
            getEarningsWeek(s, lists, notable)
              .then((w2) => cache.current.set(k2, w2))
              .catch(() => {})
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [key, weekStart, lists, notable])

  // ← / → change week (ignored while the drawer is open — it owns Escape/keys).
  useEffect(() => {
    if (picked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') setWeekStart((s) => addDays(s, -7))
      if (e.key === 'ArrowRight') setWeekStart((s) => addDays(s, 7))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picked])

  const touchX = useRef<number | null>(null)
  const onTouchStart = (e: React.TouchEvent) => (touchX.current = e.touches[0].clientX)
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchX.current == null) return
    const dx = e.changedTouches[0].clientX - touchX.current
    if (Math.abs(dx) > 60) setWeekStart((s) => addDays(s, dx < 0 ? 7 : -7))
    touchX.current = null
  }

  const weekdays = week?.days.slice(0, 5) ?? []
  const weekend = (week?.days.slice(5) ?? []).filter(hasItems)
  const c = week?.counts ?? {}

  return (
    <div className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="earnings" size="sm" />
          Earnings
          <InfoTip
            side="bottom"
            content="A weekly earnings board from moomoo. Scoped to your watchlist and holdings, plus notable mega-caps reporting the same week. Timing shows before-open / after-close. Once a company reports, the two dots are EPS and revenue vs. consensus (green beat / red miss) — a double beat is both green. Click any name for the full detail: surprise %, YoY, price reaction history and key points."
          />
        </h2>
        <Hint>
          This week's releases for the names you follow — release timing, beat/miss once reported, and the
          numbers behind it. Swipe or use ← → to change week.
        </Hint>
      </div>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface/50 px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setWeekStart((s) => addDays(s, -7))}
            title="Previous week (←)"
            className="cursor-pointer rounded-lg border border-hairline px-2 py-1 text-sm text-ink-2 hover:border-edge hover:text-ink"
          >
            ‹
          </button>
          <span className="min-w-[168px] text-center text-sm font-bold text-ink">
            {week ? rangeLabel(week.week_start, week.week_end) : rangeLabel(weekStart, addDays(weekStart, 6))}
          </span>
          <button
            type="button"
            onClick={() => setWeekStart((s) => addDays(s, 7))}
            title="Next week (→)"
            className="cursor-pointer rounded-lg border border-hairline px-2 py-1 text-sm text-ink-2 hover:border-edge hover:text-ink"
          >
            ›
          </button>
        </div>
        <button
          type="button"
          onClick={() => setWeekStart(thisMonday)}
          disabled={weekStart === thisMonday}
          className="cursor-pointer rounded-lg border border-hairline px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:border-edge hover:text-ink disabled:opacity-40"
        >
          Today
        </button>

        <span className="mx-1 h-4 w-px bg-hairline" />
        <ScopeChip active={wl} onClick={() => setWl((v) => !v)}>
          Watchlist
        </ScopeChip>
        <ScopeChip active={ho} onClick={() => setHo((v) => !v)}>
          ★ Holdings
        </ScopeChip>
        <ScopeChip active={notable} onClick={() => setNotable((v) => !v)}>
          ＋ Notable
        </ScopeChip>

        <span className="ml-auto flex items-center gap-2 text-[11px] text-ink-muted">
          {loading && <span>loading…</span>}
          {week && (
            <span className="tabular-nums">
              {c.total ?? 0} names · {c.released ?? 0} reported · {c.upcoming ?? 0} upcoming
            </span>
          )}
        </span>
      </div>

      {/* everything that has reported this week, with Claude's key points */}
      {week && <ResultsBoard items={week.days.flatMap((d) => [...d.before, ...d.regular, ...d.after])} account={account} onPick={setPicked} />}

      {/* legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-ink-muted">
        <span className="flex items-center gap-1.5">
          <BeatDots eps={true} rev={true} /> double beat
        </span>
        <span className="flex items-center gap-1.5">
          <BeatDots eps={true} rev={false} /> mixed
        </span>
        <span className="flex items-center gap-1.5">
          <BeatDots eps={false} rev={false} /> double miss
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-1 rounded-sm" style={{ background: 'var(--color-brand)' }} /> held
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-1 rounded-sm" style={{ background: '#3987e5' }} /> watchlist
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-1 rounded-sm" style={{ background: '#383835' }} /> notable
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-down/40 bg-down/10 px-4 py-3 text-sm text-down">{error}</div>
      )}

      {/* board */}
      <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {!week && loading ? (
          <p className="py-16 text-center text-sm text-ink-muted">Loading week…</p>
        ) : week && (c.total ?? 0) === 0 ? (
          <p className="rounded-xl border border-dashed border-hairline bg-page/40 px-4 py-12 text-center text-sm text-ink-muted">
            No earnings for your scope this week. Try ＋ Notable, or swipe to another week.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
              {weekdays.map((day) => (
                <DayColumn key={day.date} day={day} today={today} onPick={setPicked} />
              ))}
            </div>
            {weekend.length > 0 && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {weekend.map((day) => (
                  <DayColumn key={day.date} day={day} today={today} onPick={setPicked} />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <EarningsDetailDrawer item={picked} account={account} onClose={() => setPicked(null)} />
    </div>
  )
}
