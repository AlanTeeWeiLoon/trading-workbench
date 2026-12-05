import type { TradeAutopsy } from '../../types'
import { InfoTip } from '../ui/Tooltip'

/* Trade Lessons -> Your Rules: one row per rule - how often you kept it (a
 * ring), what it means, how trades went kept vs broken, and the verdict: does
 * this rule actually pay for YOU (points per trade), or not yet. */

type Rule = TradeAutopsy['rules'][number]

const pct = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const rate = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`)
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')

const MEANS: Record<string, string> = {
  no_chase: 'No buys stretched far above the 20-day line after a run.',
  with_trend: 'No buys under a falling 200-day line.',
  stop: 'A stop order went in with the trade (every closed trade).',
  cut_loss: 'Losers closed within 2 ATR / 8% (losing trades only).',
  protect_win: 'A trade that got 2+ ATR in profit never closed red.',
  no_avg_down: 'No adding below the first buy while losing.',
}

type Verdict = { label: string; cls: string; text: string; gap: number | null }

function verdict(r: Rule): Verdict {
  const gap = r.kept_avg != null && r.broken_avg != null ? r.kept_avg - r.broken_avg : null
  if (r.broken < 3 || gap == null)
    return { label: 'Rarely Broken', cls: 'border-edge bg-page text-ink-2', text: `Broken ${r.broken} time${r.broken === 1 ? '' : 's'} - too few to measure. Keep it up.`, gap }
  if (gap >= 2)
    return { label: 'Pays Off', cls: 'border-up/50 bg-up/10 text-up', text: `Breaking it cost ${gap.toFixed(1)} points a trade.`, gap }
  if (gap <= -2)
    return {
      label: 'Not Paying Yet',
      cls: 'border-warn/50 bg-warn/10 text-warn',
      text:
        r.key === 'stop'
          ? `Trades without a stop did ${(-gap).toFixed(1)} points better - your stops sit too close (see Your Stops).`
          : `Trades that broke it did ${(-gap).toFixed(1)} points better - not a problem for you so far.`,
      gap,
    }
  return { label: 'No Clear Difference', cls: 'border-edge bg-page text-ink-2', text: 'Kept or broken, trades did about the same.', gap }
}

/** Kept share as a ring: green kept, red broken. */
function Ring({ kept, n }: { kept: number; n: number }) {
  const f = n ? kept / n : 0
  const R = 20
  const C = 2 * Math.PI * R
  const good = f >= 0.9 ? 'var(--color-up)' : f >= 0.7 ? 'var(--color-warn)' : 'var(--color-down)'
  return (
    <div className="relative grid h-14 w-14 shrink-0 place-items-center" title={`Kept ${kept} of ${n}`}>
      <svg viewBox="0 0 48 48" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
        <circle cx="24" cy="24" r={R} fill="none" stroke="var(--color-down)" strokeOpacity="0.28" strokeWidth="5" />
        <circle cx="24" cy="24" r={R} fill="none" stroke={good} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${f * C} ${C}`} />
      </svg>
      <span className="text-[13px] font-bold tabular-nums text-ink">{Math.round(f * 100)}%</span>
    </div>
  )
}

/** Kept vs broken as two labelled numbers with a win rate under each. */
function Side({ label, avg, win, n, strong, lossesOnly }: { label: string; avg: number | null; win: number | null; n: number; strong: boolean; lossesOnly?: boolean }) {
  return (
    <div className={`min-w-0 rounded-lg px-2.5 py-1.5 ${strong ? 'bg-page' : 'bg-page/50'}`}>
      <p className="text-[10.5px] font-medium uppercase tracking-wider text-ink-muted">
        {label} <span className="normal-case tracking-normal">· {n}</span>
      </p>
      <p className={`text-[17px] font-bold leading-tight tabular-nums ${tone(avg)}`}>{n ? pct(avg) : '—'}</p>
      <p className="text-[11px] tabular-nums text-ink-muted">{!n ? 'none' : lossesOnly ? 'avg loss' : `${rate(win)} won`}</p>
    </div>
  )
}

export function RulesPanel({ data }: { data: TradeAutopsy }) {
  const rows = data.rules.map((r) => ({ r, v: verdict(r), n: r.kept + r.broken }))
  const checks = data.trades.flatMap((t) => t.rules.filter((x) => x.ok != null))
  const keptAll = checks.length ? checks.filter((x) => x.ok).length / checks.length : null
  const costly = rows.filter((x) => x.v.label === 'Pays Off').sort((a, b) => (b.v.gap ?? 0) - (a.v.gap ?? 0))[0]
  return (
    <section className="ui-rise rounded-2xl border border-hairline bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-ink">
            Your Rules
            <InfoTip
              content={
                'Six trading rules checked on every trade.\n**Kept / Broken**: the average return and win rate of the trades that kept the rule against those that broke it.\n**Pays Off**: breaking it cost 2+ points a trade.\n**Not Paying Yet**: trades that broke it did better - the rule needs a second look.\nRules that don\'t apply to a trade (e.g. Loss Kept Small on a winner) are skipped.'
              }
            />
          </h3>
          <p className="text-[12.5px] text-ink-2">
            You kept <b className="text-ink">{rate(keptAll)}</b> of the rule checks.
            {costly && (
              <>
                {' '}
                The one that matters most: <b className="text-ink">{costly.r.label}</b> - breaking it cost {costly.v.gap?.toFixed(1)} points a trade.
              </>
            )}
          </p>
        </div>
      </div>
      <ul className="grid gap-2 @5xl/lessons:grid-cols-2">
        {rows.map(({ r, v, n }) => (
          <li key={r.key} className="rounded-xl border border-hairline p-3">
            <div className="flex items-start gap-3">
              <Ring kept={r.kept} n={n} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-[14px] font-bold text-ink">{r.label}</p>
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${v.cls}`}>{v.label}</span>
                </div>
                <p className="text-[12px] text-ink-muted">
                  {MEANS[r.key] ?? ''} Kept {r.kept} of {n}.
                </p>
              </div>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <Side label="Kept" avg={r.kept_avg} win={r.kept_win} n={r.kept} strong lossesOnly={r.key === 'cut_loss'} />
              <Side label="Broken" avg={r.broken_avg} win={r.broken_win} n={r.broken} strong={false} lossesOnly={r.key === 'cut_loss'} />
            </div>
            <p className={`mt-2 text-[12px] ${v.label === 'Pays Off' ? 'text-up' : v.label === 'Not Paying Yet' ? 'text-warn' : 'text-ink-2'}`}>{v.text}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
