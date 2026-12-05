import { stockHref } from '../../hooks/useHashRoute'
import { displayCode, money } from '../../lib/format'
import { shortSource } from '../../lib/planLevels'
import type { Account, EarningsTrack, Quote, SignalSummary, SourceCall, StockQuality, TechSignal } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLogo } from '../ui/TickerLogo'

type Common = { codes: string[]; colorOf: (c: string) => string; setFocus: (c: string | null) => void; account: Account }

const hover = (c: string, setFocus: (c: string | null) => void) => ({ 'data-cmp': c, onMouseEnter: () => setFocus(c), onMouseLeave: () => setFocus(null) })

function Shell({ title, sub, delay, children }: { title: string; sub: string; delay: number; children: React.ReactNode }) {
  return (
    <section className="sa-rise @container rounded-3xl border border-hairline bg-surface p-4 sm:p-5" style={{ animationDelay: `${delay}ms` }}>
      <h3 className="text-[17px] font-bold text-ink">{title}</h3>
      <p className="mb-3 text-[12px] text-ink-muted">{sub}</p>
      {children}
    </section>
  )
}

function Name({ c, colorOf, account }: { c: string; colorOf: (c: string) => string; account: Account }) {
  return (
    <a href={stockHref(c, account)} className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-bold text-ink ticker-link">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(c) }} />
      <TickerLogo symbol={displayCode(c)} size={20} rounded="rounded" />
      {displayCode(c)}
    </a>
  )
}

/* ---- Chart Check: where each one stands on the chart, side by side -------- */

const VERDICT: Record<string, { label: string; cls: string; tip: string }> = {
  READY: { label: 'Ready', cls: 'bg-up/15 text-up ring-up/40', tip: 'A measured setup is live and its entry is near' },
  WAIT: { label: 'Wait', cls: 'bg-warn/15 text-warn ring-warn/40', tip: 'A setup is forming; not there yet' },
  CAUTION: { label: 'Caution', cls: 'bg-down/15 text-down ring-down/40', tip: 'Something stands in the way (earnings, a broken trend…)' },
  NO_SETUP: { label: 'No Setup', cls: 'bg-hairline/60 text-ink-muted ring-hairline', tip: 'No measured setup on this chart now' },
}
const CHECK_SHORT: Record<string, string> = { Trend: 'Trend', MACD: 'MACD', RSI: 'RSI', Stochastic: 'Stoch', Bollinger: 'Boll', Volume: 'Vol' }

function RsiGauge({ v }: { v: number | null }) {
  if (v == null) return <span className="text-[11.5px] text-ink-muted">—</span>
  const tone = v >= 70 ? 'text-down' : v <= 30 ? 'text-up' : 'text-ink'
  return (
    <div className="min-w-0" title={v >= 70 ? 'Overbought (70+)' : v <= 30 ? 'Oversold (30 or less)' : 'Neutral (30-70)'}>
      <div className="relative h-2 rounded-full bg-hairline/50">
        <span className="absolute inset-y-0 left-0 w-[30%] rounded-l-full bg-up/25" />
        <span className="absolute inset-y-0 right-0 w-[30%] rounded-r-full bg-down/25" />
        <span className="absolute top-1/2 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow" style={{ left: `${Math.max(2, Math.min(98, v))}%` }} />
      </div>
      <p className={`mt-0.5 text-[11px] font-bold tabular-nums ${tone}`}>RSI {v.toFixed(0)}</p>
    </div>
  )
}

function RangeBar({ q }: { q: Quote | null }) {
  const lo = q?.week52_low
  const hi = q?.week52_high
  const p = q?.last_price
  if (lo == null || hi == null || p == null || hi <= lo) return <span className="text-[11.5px] text-ink-muted">—</span>
  const at = Math.max(0, Math.min(1, (p - lo) / (hi - lo)))
  const off = (p / hi - 1) * 100
  return (
    <div className="min-w-0" title={`52-week range ${money(lo)} – ${money(hi)}`}>
      <div className="relative h-2 rounded-full" style={{ background: 'linear-gradient(90deg, color-mix(in srgb, var(--color-down) 45%, transparent), color-mix(in srgb, var(--color-up) 45%, transparent))' }}>
        <span className="absolute top-1/2 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow" style={{ left: `${at * 100}%` }} />
      </div>
      <p className="mt-0.5 text-[11px] font-semibold tabular-nums text-ink-2">{off > -0.5 ? 'At 52W high' : `${off.toFixed(0)}% from high`}</p>
    </div>
  )
}

export function ChartCheck({ codes, colorOf, setFocus, account, tech, summary, quotes }: Common & { tech: Record<string, TechSignal> | null; summary: Record<string, SignalSummary> | null; quotes: Record<string, Quote | null> }) {
  return (
    <Shell title="Chart Check" sub="Where each one stands on its daily chart right now: the signal verdict, six readings (green bullish, red bearish), RSI and the 52-week range." delay={380}>
      {!tech || !summary ? (
        <SkeletonBar className="h-48 w-full rounded-2xl" />
      ) : (
        <div className="space-y-2">
          {codes.map((c, i) => {
            const t = tech[c]
            const s = summary[c]
            const v = VERDICT[s?.verdict ?? 'NO_SETUP'] ?? VERDICT.NO_SETUP
            const setup = s?.setup
            return (
              <div
                key={c}
                {...hover(c, setFocus)}
                className={`sa-rise grid grid-cols-2 items-center gap-x-3 gap-y-2 rounded-2xl border border-hairline bg-page/40 px-3 py-2.5 transition-opacity duration-200 @3xl:grid-cols-[8.5rem_7rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]`}
                style={{ animationDelay: `${420 + i * 40}ms` }}
              >
                <Name c={c} colorOf={colorOf} account={account} />
                <span className={`justify-self-end rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ring-1 @3xl:justify-self-start ${v.cls}`} title={s?.headline || v.tip}>
                  {v.label}
                </span>
                <div className="col-span-2 flex items-end gap-1.5 @3xl:col-span-1">
                  {t?.available ? (
                    t.checks.map((k) => (
                      <span key={k.key} className="flex flex-col items-center gap-0.5" title={`${k.label}: ${k.state}${k.detail ? ` · ${k.detail}` : ''}`}>
                        <span className={`h-3.5 w-3.5 rounded-full ring-2 ring-surface ${k.vote > 0 ? 'bg-up' : k.vote < 0 ? 'bg-down' : 'bg-ink-muted/40'}`} />
                        <span className="text-[9.5px] font-semibold text-ink-muted">{CHECK_SHORT[k.label] ?? k.label}</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-[11.5px] text-ink-muted">No saved daily bars</span>
                  )}
                  {t?.available && t.verdict && (
                    <span className={`ml-1 self-center text-[11.5px] font-bold ${t.tone > 0 ? 'text-up' : t.tone < 0 ? 'text-down' : 'text-ink-2'}`}>{t.verdict}</span>
                  )}
                </div>
                <RsiGauge v={t?.rsi ?? null} />
                <RangeBar q={quotes[c] ?? null} />
                <div className="col-span-2 min-w-0 text-[11.5px] @3xl:col-span-1">
                  {setup ? (
                    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-hairline px-2 py-0.5 font-semibold text-ink-2" title={s?.headline}>
                      <span className={setup.direction === 'LONG' ? 'text-up' : 'text-down'}>{setup.direction === 'LONG' ? '▲' : '▼'}</span>
                      <span className="truncate">
                        {setup.strategy} · {setup.timeframe === 'WEEK' ? 'W' : 'D'} · {setup.stage.toLowerCase()}
                      </span>
                    </span>
                  ) : (
                    <span className="text-ink-muted">No live setup</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Shell>
  )
}

/* ---- Report Card: ValueSource's grades + the earnings record --------------- */

const GRADES: [string, string][] = [
  ['PROFITABILITY_RANK', 'Profit'],
  ['GROWTH_RANK', 'Growth'],
  ['FINANCIAL_STRENGTH_RANK', 'Strength'],
  ['PREDICTABILITY_RANK', 'Predictable'],
  ['MOAT_RANK', 'Moat'],
  ['VALUATION_RANK', 'Valuation'],
]
function grade(v: string | undefined): { text: string; cls: string } {
  if (!v) return { text: '—', cls: 'text-ink-muted/60' }
  const u = v.toUpperCase()
  const good = ['HIGH', 'VERY_HIGH', 'WIDE', 'UNDERVALUED', 'VERY_UNDERVALUED', 'STRONG']
  const mid = ['MEDIUM', 'MODERATE', 'NARROW', 'FAIRLY_VALUED', 'FAIR']
  const words: Record<string, string> = { MEDIUM: 'Med', VERY_UNDERVALUED: 'V. Cheap', UNDERVALUED: 'Cheap', FAIRLY_VALUED: 'Fair', OVERVALUED: 'Pricey', VERY_OVERVALUED: 'V. Pricey', NO_MOAT: 'None', NONE: 'None' }
  const text = words[u] ?? u.charAt(0) + u.slice(1).toLowerCase().replace(/_/g, ' ')
  const cls = good.includes(u) ? 'bg-up/15 text-up' : mid.includes(u) ? 'bg-warn/15 text-warn' : 'bg-down/15 text-down'
  return { text, cls }
}

export function ReportCard({ codes, colorOf, setFocus, account, quality, earnings }: Common & { quality: Record<string, StockQuality | null>; earnings: Record<string, EarningsTrack | null> | null }) {
  return (
    <Shell title="Report Card" sub="ValueSource's grades for each company, and how often it beat the EPS estimate (saved reports, newest on the right)." delay={420}>
      <div className="overflow-x-auto">
        <div className="min-w-[40rem]">
          <div className="grid grid-cols-[7.5rem_repeat(6,minmax(0,1fr))_9.5rem] gap-1.5 pb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">
            <span />
            {GRADES.map(([, l]) => (
              <span key={l} className="text-center">
                {l}
              </span>
            ))}
            <span className="text-center">EPS Beats</span>
          </div>
          <div className="space-y-1.5">
            {codes.map((c, i) => {
              const ranks = Object.fromEntries((quality[c]?.ranks ?? []).map((r) => [r.name, r.value]))
              const tr = earnings?.[c]
              const reps = [...(tr?.reports ?? [])].filter((r) => r.eps_surprise != null && r.date).sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-8)
              const tally = tr?.stats.eps
              return (
                <div
                  key={c}
                  {...hover(c, setFocus)}
                  className={`sa-rise grid grid-cols-[7.5rem_repeat(6,minmax(0,1fr))_9.5rem] items-center gap-1.5 transition-opacity duration-200`}
                  style={{ animationDelay: `${460 + i * 40}ms` }}
                >
                  <Name c={c} colorOf={colorOf} account={account} />
                  {GRADES.map(([k]) => {
                    const g = grade(ranks[k])
                    return (
                      <span key={k} className={`truncate rounded-lg px-1.5 py-1 text-center text-[11.5px] font-bold ${g.cls}`}>
                        {g.text}
                      </span>
                    )
                  })}
                  <span className="flex items-center justify-center gap-1.5" title={tally?.n ? `${tally.beat} of ${tally.n} reports beat the EPS estimate` : 'No saved earnings reports yet (open Earnings Track Record on its page)'}>
                    {earnings == null ? (
                      <span className="h-3 w-20 animate-pulse rounded bg-hairline" />
                    ) : reps.length ? (
                      <>
                        <span className="flex gap-0.5">
                          {reps.map((r, j) => (
                            <span key={j} className={`h-3 w-1.5 rounded-sm ${(r.eps_surprise ?? 0) > 0 ? 'bg-up' : (r.eps_surprise ?? 0) < 0 ? 'bg-down' : 'bg-ink-muted/50'}`} />
                          ))}
                        </span>
                        {tally?.beat_rate != null && <span className="text-[12px] font-bold tabular-nums text-ink">{Math.round(tally.beat_rate * 100)}%</span>}
                      </>
                    ) : (
                      <span className="text-[11.5px] text-ink-muted">—</span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-ink-muted">A dash = ValueSource hasn&apos;t captured that stock yet (open it on ValueSource) or no saved report.</p>
    </Shell>
  )
}

/* ---- What the Sources Say: the Insight sources' mood and latest calls ------ */

const STANCE: Record<string, { label: string; cls: string; bar: string }> = {
  bullish: { label: 'Bullish', cls: 'bg-up/15 text-up', bar: 'var(--color-up)' },
  bearish: { label: 'Bearish', cls: 'bg-down/15 text-down', bar: 'var(--color-down)' },
  watch: { label: 'Watch', cls: 'bg-warn/15 text-warn', bar: 'var(--color-warn)' },
  neutral: { label: 'Neutral', cls: 'bg-hairline text-ink-muted', bar: 'var(--color-ink-muted)' },
}
const DAYS = 30
const ORDER = ['bullish', 'bearish', 'watch', 'neutral']

export function SourcesSay({ codes, colorOf, setFocus, account, calls }: Common & { calls: Record<string, SourceCall[]> | null }) {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10)
  return (
    <Shell title="What the Sources Say" sub={`The video sources' mood on each over the last ${DAYS} days, and their latest calls.`} delay={460}>
      {!calls ? (
        <SkeletonBar className="h-40 w-full rounded-2xl" />
      ) : (
        <div className="grid gap-2.5 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {codes.map((c, i) => {
            const all = [...(calls[c] ?? [])].sort((a, b) => b.call_date.localeCompare(a.call_date))
            const recent = all.filter((x) => x.call_date >= since)
            const n = (s: string) => recent.filter((x) => x.stance === s).length
            const tally = (['bullish', 'watch', 'neutral', 'bearish'] as const).map((s) => ({ s, n: n(s) })).filter((t) => t.n)
            // the biggest group (bullish wins a tie over bearish over the rest)
            const mood = tally.length ? [...tally].sort((a, b) => b.n - a.n || ORDER.indexOf(a.s) - ORDER.indexOf(b.s))[0].s : null
            return (
              <div
                key={c}
                {...hover(c, setFocus)}
                className={`sa-rise flex flex-col rounded-2xl border border-hairline bg-page/40 p-3 transition-opacity duration-200`}
                style={{ animationDelay: `${500 + i * 40}ms` }}
              >
                <div className="flex items-center gap-2">
                  <Name c={c} colorOf={colorOf} account={account} />
                  {mood && <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${STANCE[mood].cls}`}>Mostly {STANCE[mood].label}</span>}
                </div>
                {recent.length ? (
                  <>
                    <div className="mt-2 flex h-2 overflow-hidden rounded-full">
                      {tally.map((t) => (
                        <span key={t.s} className="sa-bar h-full" style={{ width: `${(t.n / recent.length) * 100}%`, background: STANCE[t.s].bar }} title={`${STANCE[t.s].label}: ${t.n}`} />
                      ))}
                    </div>
                    <p className="mt-1 text-[10.5px] text-ink-muted">
                      {recent.length} call{recent.length === 1 ? '' : 's'} · {tally.map((t) => `${t.n} ${STANCE[t.s].label.toLowerCase()}`).join(' · ')}
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[11.5px] text-ink-muted">No calls in the last {DAYS} days.</p>
                )}
                <ul className="mt-2 space-y-1.5">
                  {all.slice(0, 3).map((x) => (
                    <li key={x.id} className="text-[11.5px] leading-snug">
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded px-1.5 py-px text-[10px] font-bold ${(STANCE[x.stance] ?? STANCE.neutral).cls}`}>{(STANCE[x.stance] ?? STANCE.neutral).label}</span>
                        <span className="font-semibold text-ink-2">{shortSource(x.source)}</span>
                        <span className="ml-auto tabular-nums text-ink-muted">{x.call_date.slice(5)}</span>
                      </div>
                      {x.note && <p className="mt-0.5 line-clamp-2 text-ink-muted">{x.note}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      )}
    </Shell>
  )
}
