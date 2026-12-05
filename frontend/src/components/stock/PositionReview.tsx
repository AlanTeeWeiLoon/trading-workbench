import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getCashFlow, getPositionReview } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { usePnlFmt } from '../../lib/currency'
import { displayCode } from '../../lib/format'
import { useRealShown } from '../../lib/privacy'
import type { Account, PaReview, Position, PositionReview as Review } from '../../types'
import { ACTION, analyzerHref } from '../account/AnalyzerChip'
import { SkeletonBar } from '../ui/Skeleton'
import { InfoTip } from '../ui/Tooltip'

/* The position you hold, reviewed: is it protected, how big is it, where it
 * stands, how you got in, what the trend and the Analyzer say, and how this
 * stock has gone for you before. Reads GET /position_review (fills + cached
 * bars + moomoo's live working orders) plus the broker position, the cash-
 * flow ledger and the Analyzer read already on the page. Same yardsticks as
 * Trade Lessons, so the advice here matches that page. */

type Tone = 'ok' | 'warn' | 'bad' | 'info'
const ICON: Record<Tone, { mark: string; cls: string }> = {
  ok: { mark: '✓', cls: 'border-up/50 bg-up/10 text-up' },
  warn: { mark: '!', cls: 'border-warn/50 bg-warn/10 text-warn' },
  bad: { mark: '✕', cls: 'border-down/50 bg-down/10 text-down' },
  info: { mark: 'i', cls: 'border-edge bg-page text-ink-muted' },
}
interface Check {
  key: string
  tone: Tone
  title: string
  body: ReactNode
}

const r1 = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`
const pct = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const day = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' })

export function PositionReview({
  code,
  account,
  pos,
  review,
  nextEarnings,
}: {
  code: string
  account: Account
  pos: Position
  review: PaReview | undefined
  nextEarnings: string | null
}) {
  const r = usePolling(() => getPositionReview(account, code), 60_000, [account, code])
  const flow = usePolling(() => getCashFlow(account), 300_000, [account])
  const { fmt } = usePnlFmt()
  const realShown = useRealShown()
  const showMoney = account !== 'real' || realShown
  if (r.data === null && !r.error) return <SkeletonBar className="h-48 w-full" />
  if (!r.data) return null
  const d: Review = r.data
  const ccy = code.startsWith('SG.') ? 'S$' : code.startsWith('HK.') ? 'HK$' : '$'
  const px = (v: number | null | undefined) => (v == null ? '—' : `${ccy}${v.toFixed(v >= 100 ? 2 : v >= 1 ? 2 : 4)}`)
  const money = (v: number) => (showMoney ? fmt(v) : '••••')
  const price = d.now.price ?? pos.current_price
  const avg = d.position?.avg_entry ?? pos.cost_price ?? null
  const qty = pos.qty
  const atr = d.now.atr
  const checks: Check[] = []

  // 1. protection: a stop working right now
  const stop = d.stops[0]
  if (!d.stops_known) {
    checks.push({ key: 'stop', tone: 'info', title: 'Stop Order: Unknown', body: "moomoo's live orders couldn't be read, so this can't tell whether a stop is working." })
  } else if (stop && stop.price != null && price != null) {
    const dist = ((price - stop.price) / price) * 100
    const atrDist = atr ? (price - stop.price) / atr : null
    const lose = qty * (price - stop.price)
    const locked = avg != null && stop.price >= avg
    const tight = atrDist != null && atrDist < 1
    checks.push({
      key: 'stop',
      tone: tight ? 'warn' : 'ok',
      title: locked ? 'Stop Locks In a Profit' : 'Stop Order Working',
      body: (
        <>
          {stop.kind === 'trailing' ? `Trailing ${stop.trail} - about ` : 'At '}
          <b className="text-ink">{px(stop.price)}</b>, {dist.toFixed(1)}%{atrDist != null && ` / ${atrDist.toFixed(1)} ATR`} under the price. If it hits you{' '}
          {locked ? 'keep' : 'lose'} about <b data-money className="text-ink">{money(Math.abs(lose))}</b> from here.
          {tight && ' Under 1 ATR: in Trade Lessons, stops that close were hit 13 of 14 times - often by noise.'}
        </>
      ),
    })
  } else {
    const was = d.first_stop && d.first_stop.kind !== 'lock_only' && d.first_stop.price != null ? d.first_stop.price : null
    checks.push({
      key: 'stop',
      tone: 'bad',
      title: 'No Stop Order Working',
      body: (
        <>
          Nothing sells this automatically if it keeps falling
          {was != null && (
            <>
              {' '}- the stop you placed with the buy at <b className="text-ink">{px(was)}</b> is no longer working
            </>
          )}
          .{d.r_now != null && d.r_now < -1 && <> You're now <b className="text-down">{d.r_now.toFixed(1)}R</b> - {Math.abs(d.r_now).toFixed(1)}× the risk you planned.</>}
        </>
      ),
    })
  }

  // 2. a winner that should be protected / one that gave back
  const p = d.path
  if (p && p.now_atr != null) {
    const protectedBE = stop?.price != null && avg != null && stop.price >= avg
    if (p.now_atr >= 2 && !protectedBE) {
      checks.push({
        key: 'protect',
        tone: 'warn',
        title: 'Protect the Gain',
        body: (
          <>
            Up {p.now_atr.toFixed(1)} ATR from your first buy, but no stop at or above your cost ({px(avg)}). Moving it to break-even keeps a winner from turning red -
            the rule that cost most when broken in Trade Lessons.
          </>
        ),
      })
    } else if (p.mfe_atr >= 3 && p.now_atr < p.mfe_atr / 2) {
      checks.push({
        key: 'gaveback',
        tone: 'warn',
        title: 'Gave Back Most of the Run',
        body: (
          <>
            It was up {p.mfe_atr.toFixed(1)} ATR at best and is {r1(p.now_atr)} ATR now. Decide where you'd stop it before it gives back the rest.
          </>
        ),
      })
    }
  }

  // 3. size against what you deposited
  const deposits = flow.data?.net_deposits_usd
  if (deposits && pos.cost_price != null) {
    const usd = pos.cost_price * qty * (pos.currency === 'SGD' ? 1 / (flow.data?.usd_sgd ?? 1.3) : 1)
    const share = usd / deposits
    checks.push({
      key: 'size',
      tone: share >= 0.2 ? 'warn' : 'ok',
      title: share >= 0.2 ? 'Big Position' : 'Position Size',
      body: (
        <>
          <b className="text-ink">{(share * 100).toFixed(1)}%</b> of the money you deposited is in {displayCode(code)}
          {share >= 0.2 ? ' - one bad gap here moves the whole account.' : '.'}
        </>
      ),
    })
  }

  // 4. averaging down
  const opens = d.position?.fills.filter((f) => f.side === 'open') ?? []
  const downAdds = opens.slice(1).filter((f) => f.price < opens[0].price * 0.97).length
  if (downAdds > 0) {
    checks.push({
      key: 'avgdown',
      tone: 'warn',
      title: `Averaged Down ${downAdds}×`,
      body: (
        <>
          You bought more below your first buy ({px(d.position?.first_entry)}) {downAdds} time{downAdds > 1 ? 's' : ''}; your average is now {px(avg)}. Adding to a loser
          raises the stake on a trade that's already wrong.
        </>
      ),
    })
  }

  // 5. trend now + the Analyzer
  const t = d.now.trend
  const a = review && review.action !== 'NO_DATA' ? ACTION[review.action] : null
  checks.push({
    key: 'trend',
    tone: review?.action === 'SELL' || t === 'down' ? 'bad' : review?.action === 'WATCH' || t === 'mixed' ? 'warn' : 'ok',
    title: t === 'up' ? 'Trend Up' : t === 'down' ? 'Trend Down' : 'Trend Mixed',
    body: (
      <>
        {t === 'up' ? 'Price above a rising 50-day over the 200-day.' : t === 'down' ? 'Price under the 200-day with the 50-day below it.' : 'Price between its 50- and 200-day lines.'}{' '}
        <span className="text-ink-muted">
          (50-day {px(d.now.sma50)} · 200-day {px(d.now.sma200)})
        </span>
        {a && review && (
          <>
            {' '}Analyzer:{' '}
            <a href={analyzerHref(account, code)} className="font-semibold hover:underline" style={{ color: a.color }}>
              {a.label}
            </a>{' '}
            - {review.headline}
          </>
        )}
      </>
    ),
  })

  // 6. earnings soon
  if (nextEarnings) {
    const days = Math.round((new Date(nextEarnings.slice(0, 10) + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000)
    if (days >= 0 && days <= 7)
      checks.push({
        key: 'earnings',
        tone: 'warn',
        title: days === 0 ? 'Reports Today' : `Reports in ${days} Day${days === 1 ? '' : 's'}`,
        body: 'A report can gap the price straight through a stop. Decide before the report: hold through it, trim, or exit.',
      })
  }

  // 7. how you got in
  const e = d.entry
  if (e) {
    const extra = [...e.strategies.map((s) => `${s} signal`), ...(d.sources ?? []).map((s) => `${s.source} bullish`)]
    checks.push({
      key: 'entry',
      tone: e.grade === 'good' ? 'ok' : e.grade === 'poor' ? 'bad' : 'info',
      title: `Entry: ${e.type}`,
      body: (
        <>
          First buy {px(d.position?.first_entry)} on {day(d.position!.entry_time)}
          {d.position?.hold_days != null && ` (${d.position.hold_days} days ago)`}, trend {e.trend}
          {e.fomo_flags.length > 0 && <> - {e.fomo_flags.join(', ')}</>}
          {extra.length > 0 && <> · {extra.join(' · ')}</>}.
        </>
      ),
    })
  } else if (!d.tracked) {
    checks.push({ key: 'entry', tone: 'info', title: 'Entry: Before the Order History', body: 'These shares were bought before the order archive starts, so the entry and first stop can\'t be read.' })
  }

  // 8. your record on this stock
  const h = d.history.stats
  if (h && h.trades > 0) {
    checks.push({
      key: 'record',
      tone: h.edge ? 'ok' : (h.avg_ret ?? 0) < 0 ? 'warn' : 'info',
      title: h.edge ? 'One of Your Best Stocks' : 'Your Record Here',
      body: (
        <>
          {h.trades} closed trade{h.trades === 1 ? '' : 's'}, {Math.round((h.win_rate ?? 0) * 100)}% won, average {pct(h.avg_ret)}
          {(h.avg_ret ?? 0) < 0 && ' - this stock has cost you before'}.
        </>
      ),
    })
  }

  const order: Record<Tone, number> = { bad: 0, warn: 1, info: 2, ok: 3 }
  checks.sort((x, y) => order[x.tone] - order[y.tone])
  const bad = checks.filter((c) => c.tone === 'bad').length
  const warn = checks.filter((c) => c.tone === 'warn').length
  const scored = checks.filter((c) => c.tone !== 'info')
  const clear = scored.filter((c) => c.tone === 'ok').length

  // the price ladder: every level that matters for this position on one scale
  const marks: Mark[] = []
  if (price != null) marks.push({ key: 'now', label: 'Now', price, tone: 'now' })
  if (avg != null) marks.push({ key: 'avg', label: 'Your Cost', price: avg, tone: 'cost' })
  if (d.position && Math.abs(d.position.first_entry - (avg ?? 0)) / d.position.first_entry > 0.01)
    marks.push({ key: 'first', label: 'First Buy', price: d.position.first_entry, tone: 'muted' })
  if (stop?.price != null) marks.push({ key: 'stop', label: stop.kind === 'trailing' ? 'Trailing Stop' : 'Stop', price: stop.price, tone: 'stop' })
  else if (d.first_stop?.price != null && d.first_stop.kind !== 'lock_only')
    marks.push({ key: 'oldstop', label: 'Old Stop (Off)', price: d.first_stop.price, tone: 'off' })
  if (d.now.sma50 != null) marks.push({ key: 'sma50', label: '50-Day', price: d.now.sma50, tone: 'line' })
  if (d.now.sma200 != null) marks.push({ key: 'sma200', label: '200-Day', price: d.now.sma200, tone: 'line' })

  return (
    <section data-money-only className="overflow-hidden rounded-2xl border border-hairline bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-hairline/70 px-4 py-3">
        <ScoreRing clear={clear} total={scored.length} tone={bad ? 'bad' : warn ? 'warn' : 'ok'} />
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
            Position Review
            <InfoTip
              content={
                '**What it checks**: the stop working right now, a gain left unprotected, size against your deposits, averaging down, the trend and the Analyzer, an earnings report close by, how you got in and your record on the stock.\n**Ladder**: every level that matters on one price scale.\n**R**: the move ÷ the risk you planned with your first stop.\nSame yardsticks as Account → Trade Lessons.'
              }
            />
          </h4>
          <p className="text-[12px] text-ink-muted">
            {bad > 0 ? `${bad} to fix` : warn > 0 ? 'Nothing broken' : 'All clear'}
            {warn > 0 && ` · ${warn} to watch`} · {clear} of {scored.length} checks clear
          </p>
        </div>
        {d.r_now != null && (
          <div className="ml-auto text-right">
            <p className={`text-[22px] font-bold leading-none tabular-nums ${d.r_now >= 0 ? 'text-up' : 'text-down'}`}>
              {d.r_now > 0 ? '+' : ''}
              {d.r_now.toFixed(1)}R
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">vs the risk you planned</p>
          </div>
        )}
      </div>

      {marks.length >= 2 && (
        <div className="px-4 pt-3">
          <PriceLadder marks={marks} fmt={px} up={price != null && avg != null ? price >= avg : true} />
        </div>
      )}

      <div className="grid gap-2.5 p-4 @2xl/stock:grid-cols-2 @5xl/stock:grid-cols-3">
        {checks.map((c, i) => (
          <div
            key={c.key}
            className="ui-rise relative min-w-0 overflow-hidden rounded-xl border border-hairline/70 bg-page/40 p-3"
            style={{ animationDelay: `${i * 40}ms` }}
          >
            <span className={`absolute inset-x-0 top-0 h-[3px] ${TOP[c.tone]}`} aria-hidden />
            <div className="flex items-center gap-2">
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold ${ICON[c.tone].cls}`} aria-hidden>
                {ICON[c.tone].mark}
              </span>
              <p className="min-w-0 truncate text-[13px] font-bold text-ink">{c.title}</p>
            </div>
            <p className="mt-1.5 text-[12px] leading-snug text-ink-2">{c.body}</p>
          </div>
        ))}
      </div>

      {d.history.trades.length > 0 && (
        <div className="border-t border-hairline/70 px-4 py-3">
          <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Your Last Trades in {displayCode(code)}</p>
          <div className="flex flex-wrap gap-2">
            {d.history.trades.slice(0, 4).map((t) => (
              <a
                key={t.id}
                href={`#/account/lessons/trade-${t.id}`}
                className={`ui-lift min-w-[9rem] rounded-xl border px-3 py-2 ${t.win ? 'border-up/40 bg-up/5' : 'border-down/40 bg-down/5'}`}
              >
                <p className={`text-[17px] font-bold leading-tight tabular-nums ${t.win ? 'text-up' : 'text-down'}`}>{pct(t.ret_pct)}</p>
                <p className="text-[11px] text-ink-muted">{day(t.exit_time)}</p>
                <p className="truncate text-[11.5px] text-ink-2">
                  {t.entry_type ?? 'Trade'}
                  {t.verdict && ` → ${t.verdict}`}
                </p>
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

const TOP: Record<Tone, string> = { ok: 'bg-up/70', warn: 'bg-warn/80', bad: 'bg-down/80', info: 'bg-edge' }

/** n of total checks clear, as a ring */
function ScoreRing({ clear, total, tone }: { clear: number; total: number; tone: 'ok' | 'warn' | 'bad' }) {
  const r = 20
  const c = 2 * Math.PI * r
  const f = total ? clear / total : 0
  const col = tone === 'bad' ? 'var(--color-down)' : tone === 'warn' ? 'var(--color-warn)' : 'var(--color-up)'
  return (
    <svg viewBox="0 0 52 52" className="h-12 w-12 shrink-0" aria-hidden>
      <circle cx="26" cy="26" r={r} fill="none" stroke="var(--color-edge)" strokeWidth="5" />
      <circle cx="26" cy="26" r={r} fill="none" stroke={col} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${f * c} ${c}`} transform="rotate(-90 26 26)" />
      <text x="26" y="30.5" textAnchor="middle" className="fill-ink text-[13px] font-bold tabular-nums">
        {clear}/{total}
      </text>
    </svg>
  )
}

interface Mark {
  key: string
  label: string
  price: number
  tone: 'now' | 'cost' | 'muted' | 'stop' | 'off' | 'line'
}
const MARK: Record<Mark['tone'], { dot: string; text: string }> = {
  now: { dot: 'bg-ink ring-4 ring-ink/15', text: 'text-ink font-bold' },
  cost: { dot: 'bg-brand', text: 'text-brand font-semibold' },
  muted: { dot: 'bg-ink-muted', text: 'text-ink-muted' },
  stop: { dot: 'bg-down', text: 'text-down font-semibold' },
  off: { dot: 'border-2 border-down/70 bg-surface', text: 'text-down/80 line-through' },
  line: { dot: 'bg-warn/80', text: 'text-warn/90' },
}

/** Every level of the position on one horizontal price scale: the gap
 *  between your cost and now shaded green / red, the stop (or the one that
 *  is no longer working), and the 50- / 200-day lines. Labels alternate above
 *  and below and step out a row when two would collide. */
function PriceLadder({ marks, fmt, up }: { marks: Mark[]; fmt: (v: number) => string; up: boolean }) {
  // a label is ~84px wide: how much of THIS width that is decides collisions
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(1, e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const gapPct = (88 / w) * 100
  const ps = marks.map((m) => m.price)
  const lo = Math.min(...ps)
  const hi = Math.max(...ps)
  const pad = (hi - lo) * 0.06 || hi * 0.05
  const x = (p: number) => ((p - (lo - pad)) / (hi + pad - (lo - pad))) * 100
  const sorted = [...marks].sort((a, b) => a.price - b.price)
  // lanes: 0/1 above, 2/3 below; a label needs ~14% of the width
  const lastX = [-99, -99, -99, -99]
  const lane = new Map<string, number>()
  sorted.forEach((m, i) => {
    const pos = x(m.price)
    const prefer = i % 2 === 0 ? [0, 2, 1, 3] : [2, 0, 3, 1]
    const l = prefer.find((k) => pos - lastX[k] >= gapPct) ?? prefer.reduce((b, k) => (lastX[k] < lastX[b] ? k : b), prefer[0])
    lane.set(m.key, l)
    lastX[l] = pos
  })
  const now = marks.find((m) => m.key === 'now')
  const cost = marks.find((m) => m.key === 'avg')
  const stop = marks.find((m) => m.key === 'stop')
  const top = (l: number) => (l === 0 ? 30 : l === 1 ? 0 : l === 2 ? 84 : 114)
  return (
    <div ref={ref} className="relative mx-2 h-[146px]">
      <div className="absolute inset-x-0 top-[66px] h-2 rounded-full bg-page" />
      {now && cost && (
        <div
          className={`absolute top-[66px] h-2 rounded-full ${up ? 'bg-up/60' : 'bg-down/60'}`}
          style={{ left: `${Math.min(x(now.price), x(cost.price))}%`, width: `${Math.abs(x(now.price) - x(cost.price))}%` }}
        />
      )}
      {now && stop && stop.price < now.price && (
        <div
          className="absolute top-[62px] h-4 rounded-sm border-y border-dashed border-down/50"
          style={{ left: `${x(stop.price)}%`, width: `${x(now.price) - x(stop.price)}%` }}
          title="What the stop gives up from here"
        />
      )}
      {sorted.map((m) => {
        const l = lane.get(m.key) ?? 0
        const above = l < 2
        const s = MARK[m.tone]
        const pos = x(m.price)
        const labelTop = top(l)
        return (
          <div key={m.key}>
            <span className={`absolute top-[70px] h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${s.dot}`} style={{ left: `${pos}%` }} />
            <span
              className="absolute w-px bg-edge"
              style={{ left: `${pos}%`, top: above ? labelTop + 28 : 76, height: above ? Math.max(0, 64 - (labelTop + 28)) : Math.max(0, labelTop - 76) }}
            />
            <span
              className={`absolute whitespace-nowrap leading-tight ${pos > 85 ? '-translate-x-full text-right' : pos < 15 ? '' : '-translate-x-1/2 text-center'}`}
              style={{ left: `${pos}%`, top: labelTop }}
            >
              <span className={`block text-[10px] uppercase tracking-wider ${s.text}`}>{m.label}</span>
              <span className={`block text-[12.5px] tabular-nums ${m.tone === 'now' ? 'font-bold text-ink' : 'text-ink-2'}`}>{fmt(m.price)}</span>
            </span>
          </div>
        )
      })}
    </div>
  )
}
