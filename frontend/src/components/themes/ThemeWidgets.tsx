import { useMemo, useState } from 'react'
import { getThemeExposure, getThemeMomentum } from '../../api/client'
import { themeHref } from '../../hooks/useHashRoute'
import { usePolling } from '../../hooks/usePolling'
import { rememberThemeName } from '../../lib/themes'
import type { Account, ThemeMomentum } from '../../types'
import { useInWidget } from '../dashboard/widgetContext'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'
import { ShowMoreButton } from '../ui/ShowMore'
import { displayCode } from '../../lib/format'
import { GoLink } from '../ui/GoLink'

const signed = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const sym = (c: string | null) => (c ? (c.split('.').pop() ?? c) : '')

/** One theme as a row: name, a bar sized to its move, the move. */
function MoveRow({ t, value, max }: { t: ThemeMomentum; value: number | null; max: number }) {
  const v = value ?? 0
  const up = v >= 0
  return (
    <a
      href={themeHref(t.code)}
      onClick={() => rememberThemeName(t.code, t.name)}
      className="group grid grid-cols-[minmax(0,1fr)_4.5rem_3.5rem] items-center gap-2 rounded-md px-1.5 py-1 hover:bg-page/60"
      title={`${t.name} · ${t.up} up / ${t.down} down${t.leader ? ` · leader ${sym(t.leader)}` : ''}`}
    >
      <span className="min-w-0 truncate text-[12.5px] text-ink-2 group-hover:text-ink">{t.name}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-edge/50">
        <span
          className={`block h-full rounded-full ${up ? 'bg-up' : 'bg-down'}`}
          style={{ width: `${Math.max(4, (Math.abs(v) / (max || 1)) * 100)}%` }}
        />
      </span>
      <span className={`text-right text-[12px] font-semibold tabular-nums ${up ? 'text-up' : 'text-down'}`}>{signed(value)}</span>
    </a>
  )
}

/** Dashboard: the five hottest and coldest themes, today or over the week. */
export function ThemeMomentumWidget() {
  const data = usePolling<ThemeMomentum[]>(getThemeMomentum, 300_000, [])
  const inWidget = useInWidget()
  const [span, setSpan] = useState<'day' | 'week'>('day')
  const rows = (data.data ?? []).filter((t) => t.kind === 'theme')
  const hasWeek = rows.some((t) => t.week_pct != null)
  const key = span === 'week' && hasWeek ? 'week_pct' : 'change_pct'
  const ranked = useMemo(
    () => rows.filter((t) => t[key] != null).sort((a, b) => (b[key] as number) - (a[key] as number)),
    [rows, key],
  )
  const hot = ranked.slice(0, 5)
  const cold = ranked.slice(-5).reverse()
  const max = Math.max(...[...hot, ...cold].map((t) => Math.abs((t[key] as number) ?? 0)), 0.1)

  const body = (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="inline-flex rounded-full border border-hairline bg-page/40 p-0.5 text-[11px]">
          {(['day', 'week'] as const).map((s) => (
            <button
              key={s}
              type="button"
              disabled={s === 'week' && !hasWeek}
              onClick={() => setSpan(s)}
              aria-pressed={span === s}
              title={s === 'week' && !hasWeek ? 'The week view builds up from the daily levels the app saves — ready after a few days' : undefined}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                (s === 'week' ? key === 'week_pct' : key === 'change_pct') ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
              }`}
            >
              {s === 'day' ? 'Today' : 'This Week'}
            </button>
          ))}
        </div>
        <GoLink href="#/themes" className="ml-auto">
          All Themes
        </GoLink>
      </div>
      {data.data == null ? (
        <SkeletonBar className="h-40 w-full" />
      ) : ranked.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No theme data right now.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="mb-1 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-up">Hottest</p>
            {hot.map((t) => (
              <MoveRow key={t.code} t={t} value={t[key] as number} max={max} />
            ))}
          </div>
          <div>
            <p className="mb-1 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-down">Coldest</p>
            {cold.map((t) => (
              <MoveRow key={t.code} t={t} value={t[key] as number} max={max} />
            ))}
          </div>
        </div>
      )}
      {data.error && <p className="text-[11px] text-down">{data.error}</p>}
    </div>
  )
  if (inWidget) return body
  return <section className="rounded-xl border border-hairline bg-surface p-4">{body}</section>
}

/** Account: how much of the holdings' value sits in each theme.
 *  Themes overlap (a stock counts toward every theme it's in), so this is NOT
 *  a part-to-whole - each theme is its own meter against 100% of holdings.
 *  The biggest four are hero cards (ring + the tickers inside); the rest a
 *  cloud of pills, each filled to its share (2026-11-17: was a long bar list). */
export function ThemeExposureCard({ account }: { account: Account }) {
  const data = usePolling(() => getThemeExposure(account), 60_000, [account])
  const [all, setAll] = useState(false)
  const d = data.data
  const rows = d?.themes ?? []
  const heroes = rows.slice(0, 4)
  const rest = rows.slice(4)
  const shown = all ? rest : rest.slice(0, 20)

  return (
    <section data-money-only className="ui-rise rounded-2xl border border-hairline bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-2">
          Exposure by Theme
          {rows.length > 0 && (
            <InfoTip content="The share of your holdings' market value in each moomoo theme. A stock counts fully toward every theme it's in, so the shares add up to more than 100% - each one is read on its own." />
          )}
        </h3>
        {rows.length > 0 && <span className="text-[11.5px] text-ink-muted">{rows.length} themes across your holdings</span>}
        {d && d.pending.length > 0 && (
          <span className="ml-auto text-[11px] text-ink-muted" title={d.pending.map(sym).join(', ')}>
            Reading themes for {d.pending.length} more holding{d.pending.length > 1 ? 's' : ''}… ({d.covered_pct.toFixed(0)}% covered)
          </span>
        )}
      </div>
      {data.error ? (
        <p className="text-[12px] text-down">{data.error}</p>
      ) : !d ? (
        <SkeletonBar className="h-40 w-full" />
      ) : d.positions === 0 ? (
        <p className="text-[12px] text-ink-muted">No open positions.</p>
      ) : rows.length === 0 ? (
        <p className="text-[12px] text-ink-muted">Reading your holdings&apos; themes — check back in a minute.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 lg:grid-cols-4">
            {heroes.map((r, i) => (
              <a
                key={r.code}
                href={themeHref(r.code)}
                onClick={() => rememberThemeName(r.code, r.name)}
                className="ui-lift ui-rise group relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border border-hairline/70 bg-gradient-to-br from-brand/10 to-page/30 p-3"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="flex items-center gap-3">
                  <Ring pct={r.pct} />
                  <p className="min-w-0 text-[13.5px] font-bold leading-snug text-ink group-hover:text-brand">{r.name}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {r.stocks.map((c) => (
                    <span key={c} className="rounded-md border border-hairline bg-page/60 px-1.5 py-px text-[11px] font-semibold text-ink-2">
                      {displayCode(c)}
                    </span>
                  ))}
                </div>
              </a>
            ))}
          </div>
          {rest.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {shown.map((r) => (
                <a
                  key={r.code}
                  href={themeHref(r.code)}
                  onClick={() => rememberThemeName(r.code, r.name)}
                  title={`${r.name}: ${r.pct.toFixed(0)}% of holdings · ${r.stocks.map(sym).join(', ')}`}
                  className="group relative overflow-hidden rounded-full border border-hairline bg-page/40 px-3 py-1 text-[12px] transition hover:border-brand/60"
                >
                  {/* the pill fills to its share of holdings */}
                  <span className="absolute inset-y-0 left-0 bg-brand/20 transition-[width] group-hover:bg-brand/30" style={{ width: `${Math.min(100, r.pct)}%` }} aria-hidden />
                  <span className="relative text-ink-2 group-hover:text-ink">{r.name}</span>
                  <b className="relative ml-1.5 tabular-nums text-ink">{r.pct.toFixed(0)}%</b>
                </a>
              ))}
            </div>
          )}
          {rest.length > 20 && (
            <ShowMoreButton extra={rest.length - 20} open={all} onToggle={() => setAll(!all)} label={`Show All ${rows.length} Themes`} lessLabel="Show Fewer" className="mt-2" />
          )}
        </>
      )}
    </section>
  )
}

/** a theme's share of holdings value, 0-100%, as a ring */
function Ring({ pct }: { pct: number }) {
  const r = 21
  const c = 2 * Math.PI * r
  const f = Math.min(1, pct / 100)
  return (
    <svg viewBox="0 0 54 54" className="h-14 w-14 shrink-0" aria-hidden>
      <circle cx="27" cy="27" r={r} fill="none" stroke="var(--color-edge)" strokeWidth="5.5" />
      <circle cx="27" cy="27" r={r} fill="none" stroke="var(--color-brand)" strokeWidth="5.5" strokeLinecap="round" strokeDasharray={`${f * c} ${c}`} transform="rotate(-90 27 27)" />
      <text x="27" y="31.5" textAnchor="middle" className="fill-ink text-[13px] font-bold tabular-nums">
        {pct.toFixed(0)}%
      </text>
    </svg>
  )
}
