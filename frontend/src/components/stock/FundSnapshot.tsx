import { useMemo } from 'react'
import { getCandles } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { displayCode } from '../../lib/format'
import type { CandlePoint } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'

/* The right-hand panel for an ETF or index, in place of the Company Scorecard.
 *
 * The scorecard grades a COMPANY - consensus, analysts, moat, earnings, value -
 * and on a fund every one of those is blank. What a fund trader actually asks
 * is different: how has it done, against the market, and how hard does it
 * swing? So this answers exactly that, from daily bars the app already caches:
 *
 *   - returns over 1M / 3M / 6M / YTD / 1Y, and the same for SPY beside them
 *   - beta and correlation to SPY over the last year
 *   - 20-day realised volatility, distance from the 52-week high, and where
 *     price sits against its 50- and 200-day averages
 *
 * Everything is computed client-side from closes, so it costs no extra moomoo
 * call beyond the two daily series (SPY's is almost always already cached).
 */

const BENCH = 'US.SPY'
// Ten years of daily bars, plus a margin so the 10Y row has a bar to measure
// from. Within the backend's 4000-day ceiling; a ticker's history is fetched
// once and cached, and depth doesn't count against moomoo's per-stock quota.
const DAYS = 3700

type Bar = { t: string; c: number; h: number }

const bars = (cs: CandlePoint[] | null): Bar[] =>
  (cs ?? [])
    .filter((x) => x.close != null)
    .map((x) => ({ t: x.time.slice(0, 10), c: x.close as number, h: (x.high ?? x.close) as number }))
    .sort((a, b) => (a.t < b.t ? -1 : 1))

/** Close on (or the last trading day before) a calendar date. Null when the
 *  history doesn't reach back that far — a fund younger than 10 years shows a
 *  dash on that row rather than a return measured from its launch. */
function closeOn(bs: Bar[], date: string): number | null {
  if (!bs.length || bs[0].t > date) return null
  let hit: number | null = null
  for (const b of bs) {
    if (b.t > date) break
    hit = b.c
  }
  return hit
}

function isoDaysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

function ret(bs: Bar[], from: string): number | null {
  const last = bs.at(-1)?.c
  const base = closeOn(bs, from)
  return last != null && base ? (last / base - 1) * 100 : null
}

/** [label, start date, years — set for multi-year rows, which also show the
 *  annualised rate: +250% over 10 years means little until it reads 13%/yr]. */
const PERIODS: [string, () => string, number?][] = [
  ['1M', () => isoDaysAgo(30)],
  ['3M', () => isoDaysAgo(91)],
  ['6M', () => isoDaysAgo(182)],
  ['YTD', () => `${new Date().getFullYear() - 1}-12-31`],
  ['1Y', () => isoDaysAgo(365)],
  ['3Y', () => isoDaysAgo(3 * 365), 3],
  ['5Y', () => isoDaysAgo(5 * 365), 5],
  ['10Y', () => isoDaysAgo(10 * 365), 10],
]

/** Total return over `years` → compound annual rate, %. */
const cagr = (totalPct: number | null, years?: number) =>
  totalPct == null || !years ? null : ((1 + totalPct / 100) ** (1 / years) - 1) * 100

const sma = (bs: Bar[], n: number) =>
  bs.length >= n ? bs.slice(-n).reduce((s, b) => s + b.c, 0) / n : null

/** Daily simple returns keyed by date, over the last `n` bars. */
function dailyReturns(bs: Bar[], n: number): Map<string, number> {
  const out = new Map<string, number>()
  const tail = bs.slice(-(n + 1))
  for (let i = 1; i < tail.length; i++) out.set(tail[i].t, tail[i].c / tail[i - 1].c - 1)
  return out
}

function stats(bs: Bar[], spy: Bar[]) {
  const last = bs.at(-1)?.c ?? null
  const year = bs.slice(-252)
  const high52 = year.length ? Math.max(...year.map((b) => b.h)) : null

  // 20-day realised volatility, annualised.
  const r20 = [...dailyReturns(bs, 20).values()]
  const mean20 = r20.reduce((s, x) => s + x, 0) / (r20.length || 1)
  const vol20 =
    r20.length >= 10
      ? Math.sqrt(r20.reduce((s, x) => s + (x - mean20) ** 2, 0) / (r20.length - 1)) * Math.sqrt(252) * 100
      : null

  // Beta and correlation to SPY over a year, on dates both traded.
  const a = dailyReturns(bs, 252)
  const b = dailyReturns(spy, 252)
  const xs: number[] = []
  const ys: number[] = []
  for (const [t, v] of a) {
    const w = b.get(t)
    if (w != null) {
      xs.push(v)
      ys.push(w)
    }
  }
  let beta: number | null = null
  let corr: number | null = null
  if (xs.length >= 60) {
    const mx = xs.reduce((s, x) => s + x, 0) / xs.length
    const my = ys.reduce((s, y) => s + y, 0) / ys.length
    let cov = 0
    let vx = 0
    let vy = 0
    for (let i = 0; i < xs.length; i++) {
      cov += (xs[i] - mx) * (ys[i] - my)
      vx += (xs[i] - mx) ** 2
      vy += (ys[i] - my) ** 2
    }
    beta = vy ? cov / vy : null
    corr = vx && vy ? cov / Math.sqrt(vx * vy) : null
  }

  return {
    last,
    fromHigh: last != null && high52 ? (last / high52 - 1) * 100 : null,
    vol20,
    beta,
    corr,
    sma50: sma(bs, 50),
    sma200: sma(bs, 200),
    returns: PERIODS.map(([label, from, years]) => {
      const d = from()
      return { label, years, mine: ret(bs, d), bench: ret(spy, d) }
    }),
  }
}

const pct = (v: number | null, dp = 1) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(dp)}%`
const tone = (v: number | null) => (v == null ? 'text-ink-muted' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-ink-2')

function Tile({ label, value, sub, info, cls = 'text-ink' }: {
  label: string
  value: string
  sub?: string
  info?: string
  cls?: string
}) {
  return (
    <div className="rounded-lg border border-hairline bg-page/40 px-3 py-2">
      <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-ink-muted">
        {label}
        {info && <InfoTip content={info} />}
      </p>
      <p className={`mt-0.5 text-sm font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="text-[11px] text-ink-muted">{sub}</p>}
    </div>
  )
}

export function FundSnapshot({ code, kind }: { code: string; kind: 'etf' | 'index' }) {
  const mine = usePolling(() => getCandles(code, DAYS), 600_000, [code])
  const isBench = code.toUpperCase() === BENCH
  const spy = usePolling(() => (isBench ? Promise.resolve([] as CandlePoint[]) : getCandles(BENCH, DAYS)), 600_000, [isBench])

  const s = useMemo(() => {
    const m = bars(mine.data)
    if (m.length < 30) return null
    return stats(m, isBench ? m : bars(spy.data))
  }, [mine.data, spy.data, isBench])

  const loading = mine.data === null && !mine.error
  const trend =
    s?.last == null || s.sma50 == null || s.sma200 == null
      ? null
      : s.last > s.sma50 && s.sma50 > s.sma200
        ? { text: 'Uptrend', sub: 'above 50 > 200-day', cls: 'text-up' }
        : s.last < s.sma50 && s.sma50 < s.sma200
          ? { text: 'Downtrend', sub: 'below 50 < 200-day', cls: 'text-down' }
          : { text: 'Mixed', sub: s.last > s.sma200 ? 'above 200-day, not 50-day' : 'below 200-day', cls: 'text-warn' }

  return (
    <section className="h-full rounded-xl border border-hairline bg-surface p-5">
      <div className="mb-3 flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-ink-2">{kind === 'index' ? 'Index Snapshot' : 'ETF Snapshot'}</h3>
        <InfoTip
          maxWidth="22rem"
          content={
            <>
              <p className="font-semibold text-ink">Why this instead of the Company Scorecard</p>
              <p className="mt-1">
                A fund has no earnings, analyst targets or moat, so the company scorecard would be all
                blanks. This shows what matters for a fund: how it has performed <b>against the market
                (SPY)</b>, how much it moves with it, and how volatile it is right now.
              </p>
              <p className="mt-1 text-ink-muted">
                Computed from daily closes adjusted for splits and dividends, so returns include
                distributions. 3Y and longer also show the annual rate, and their “vs SPY” compares
                annual rates.
              </p>
            </>
          }
        />
      </div>

      {loading ? (
        <SkeletonBar className="h-48 w-full" />
      ) : !s ? (
        <p className="py-10 text-center text-sm text-ink-muted">Not enough price history yet.</p>
      ) : (
        <>
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-ink-muted">
                <th className="pb-1 text-left font-medium">Return</th>
                <th className="pb-1 text-right font-medium">{displayCode(code)}</th>
                {!isBench && <th className="pb-1 text-right font-medium">SPY</th>}
                {!isBench && <th className="pb-1 text-right font-medium">vs SPY</th>}
              </tr>
            </thead>
            <tbody>
              {s.returns.map((r) => {
                // Multi-year rows compare ANNUAL rates: +400% vs +250% over ten years
                // is a 150-point gap that reads as huge but is ~4%/yr.
                const diff =
                  r.mine == null || r.bench == null
                    ? null
                    : r.years
                      ? (cagr(r.mine, r.years) as number) - (cagr(r.bench, r.years) as number)
                      : r.mine - r.bench
                return (
                  <tr key={r.label} className="border-t border-hairline">
                    <td className="py-1 text-ink-2">{r.label}</td>
                    <td className={`py-1 text-right font-semibold ${tone(r.mine)}`}>
                      {pct(r.mine, r.years ? 0 : 1)}
                      {r.years != null && r.mine != null && (
                        <span className="block text-[10px] font-normal text-ink-muted">
                          {pct(cagr(r.mine, r.years))}/yr
                        </span>
                      )}
                    </td>
                    {!isBench && (
                      <td className="py-1 text-right text-ink-muted">
                        {pct(r.bench, r.years ? 0 : 1)}
                        {r.years != null && r.bench != null && (
                          <span className="block text-[10px]">{pct(cagr(r.bench, r.years))}/yr</span>
                        )}
                      </td>
                    )}
                    {!isBench && (
                      <td className={`py-1 text-right font-semibold ${tone(diff)}`}>
                        {pct(diff)}
                        {r.years != null && diff != null && <span className="text-[10px] font-normal">/yr</span>}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {!isBench && (
              <Tile
                label="Beta vs SPY"
                value={s.beta == null ? '—' : s.beta.toFixed(2)}
                sub={s.corr == null ? undefined : `correlation ${s.corr.toFixed(2)}`}
                info="How much it moves for every 1% the S&P 500 moves, over the last year. 1.0 = in step with the market, 1.5 = half again as much (up and down), below 1 = calmer. Correlation (0-1) says how closely it follows the market at all."
              />
            )}
            <Tile
              label="Volatility (20d)"
              value={s.vol20 == null ? '—' : `${s.vol20.toFixed(0)}%`}
              sub="annualised"
              info="How much it has been swinging over the last 20 trading days, scaled to a year. The S&P 500 usually sits around 12-20%; a sector fund at 35%+ is moving hard."
            />
            <Tile
              label="From 52w High"
              value={pct(s.fromHigh)}
              cls={s.fromHigh != null && s.fromHigh > -2 ? 'text-up' : tone(s.fromHigh)}
              info="How far the last close is below the highest price of the past year. Near 0% = at or near a new high."
            />
            {trend && (
              <Tile
                label="Trend"
                value={trend.text}
                sub={trend.sub}
                cls={trend.cls}
                info="Price against its 50- and 200-day simple moving averages. Uptrend = price above the 50-day, and the 50-day above the 200-day."
              />
            )}
          </div>
        </>
      )}
    </section>
  )
}
