import { useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import type { PatternMatchRow, PatternStat } from '../../types'
import { heightLeg, levelName, type PatternOverlay } from '../charts/PatternOverlay'

/* The line above the Pattern Screener's chart pop-up: the pattern's levels at a
 * glance, and a "Why This Target?" panel that walks through where each level
 * comes from (the rules in backend services/chart_patterns.py). */

const n = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function toOverlay(r: PatternMatchRow): PatternOverlay {
  return {
    pattern: r.pattern,
    direction: r.direction,
    breakout: r.breakout,
    target: r.target,
    stop: r.stop,
    breakoutDate: r.breakout_date,
    points: r.points,
    lines: r.lines,
  }
}

/** Plain-language steps: what the shape is, what triggers it, how the target
 *  and stop are worked out, and what the target does NOT promise. */
function steps(r: PatternMatchRow, stat?: PatternStat, edgeMin = 5): { title: string; body: string }[] {
  const bull = r.direction === 'bullish'
  const lvl = levelName(r.pattern, r.direction)
  const leg = heightLeg(toOverlay(r))
  const pct = Math.abs((r.target / r.breakout - 1) * 100)
  const pts = r.points
  const out: { title: string; body: string }[] = []

  if (r.pattern.startsWith('double')) {
    const [a, mid, b] = pts
    const diff = a && b ? (Math.abs(a.p - b.p) / Math.min(a.p, b.p)) * 100 : 0
    out.push({
      title: 'The Shape',
      body: bull
        ? `Price fell into ${n(a.p)} on ${day(a.d)}, bounced to ${n(mid.p)}, then fell back to ${n(b.p)} on ${day(b.d)}, only ${diff.toFixed(1)}% from the first low. Sellers pushed price to the same floor twice and failed both times, so buyers are defending that level.`
        : `Price rose to ${n(a.p)} on ${day(a.d)}, dipped to ${n(mid.p)}, then rallied back to ${n(b.p)} on ${day(b.d)}, only ${diff.toFixed(1)}% from the first high. Buyers hit the same ceiling twice and failed both times.`,
    })
  } else if (r.pattern.endsWith('triangle')) {
    const flat = pts.filter((p) => p.label === 'Resistance' || p.label === 'Support')
    const slope = pts.filter((p) => p.label === 'Higher low' || p.label === 'Lower high')
    out.push({
      title: 'The Shape',
      body: bull
        ? `Price hit the same ceiling near ${n(r.breakout)} ${flat.length} times, while each pullback stopped higher (${slope.map((p) => n(p.p)).join(' → ')}). Sellers hold one price, but buyers keep stepping in sooner. Once that supply is used up, price tends to push through.`
        : `Price held the same floor near ${n(r.breakout)} ${flat.length} times, while each bounce topped out lower (${slope.map((p) => n(p.p)).join(' → ')}). Buyers defend one price, but sellers keep arriving sooner.`,
    })
  } else {
    const a = pts[0]
    const b = pts[1]
    out.push({
      title: 'The Shape',
      body: bull
        ? `A sharp run (the pole) from ${n(a.p)} on ${day(a.d)} to ${n(b.p)} on ${day(b.d)}, then a short, tight pause (the flag) that gave back little of it. Holders aren't selling into the strength, so the move often resumes.`
        : `A sharp drop (the pole) from ${n(a.p)} on ${day(a.d)} to ${n(b.p)} on ${day(b.d)}, then a short, tight bounce (the flag) that won back little of it.`,
    })
  }

  const side = bull ? 'above' : 'below'
  let state: string
  if (r.status === 'forming') {
    state = `It hasn't triggered yet: the last close ${n(r.last)} is ${Math.abs(r.to_breakout_pct).toFixed(1)}% ${bull ? 'below' : 'above'} it. Until then this is only a possible pattern.`
  } else if (r.retest) {
    state = `It closed ${side} on ${day(r.breakout_date ?? r.last_date)} and is now back at the level (${n(r.last)}). A retest like this is common. Holding the level keeps the pattern alive, and a close well back ${bull ? 'under' : 'over'} it means the breakout failed.`
  } else {
    state = `It closed ${side} on ${day(r.breakout_date ?? r.last_date)}, so the pattern is confirmed.`
  }
  out.push({
    title: `The Trigger: ${lvl} ${n(r.breakout)}`,
    body: `${r.pattern.startsWith('double') ? `The ${lvl.toLowerCase()} is the ${bull ? 'peak between the two lows' : 'dip between the two highs'}.` : r.pattern.endsWith('triangle') ? `The ${lvl.toLowerCase()} is the flat side of the triangle.` : `The flag edge is the ${bull ? 'top' : 'bottom'} of the pause.`} A daily close ${side} it confirms the pattern. ${state}`,
  })

  const legTxt = leg ? `${n(leg.from)} → ${n(leg.to)}` : ''
  out.push({
    title: `The Target: ${n(r.target)}`,
    body: `The measured-move rule (Edwards & Magee, Bulkowski): after a breakout, price tends to travel about as far as the pattern is tall. ${
      r.pattern.endsWith('flag')
        ? `For a flag the height is the pole (${legTxt}), about ${pct.toFixed(1)}%`
        : `Height = ${r.pattern.startsWith('double') ? (bull ? 'the lowest low to the neckline' : 'the highest high to the neckline') : bull ? 'the first higher low to the ceiling' : 'the first lower high to the floor'} (${legTxt}), about ${pct.toFixed(1)}%`
    }. Projected from the breakout: ${n(r.breakout)} ${bull ? '+' : '−'} ${pct.toFixed(1)}% = ${n(r.target)}. On the chart, the two amber arrows are the same height.`,
  })

  const rr = r.risk_pct !== 0 ? Math.abs(r.upside_pct / r.risk_pct) : null
  out.push({
    title: `The Stop: ${n(r.stop)}`,
    body: `${
      r.pattern.startsWith('double')
        ? `2% ${bull ? 'under the lowest low' : 'over the highest high'}: past it the pattern no longer exists.`
        : r.pattern.endsWith('triangle')
          ? `2% ${bull ? 'under the last higher low' : 'over the last lower high'}: past it the triangle is broken.`
          : `1% ${bull ? 'under the flag low' : 'over the flag high'}: past it the pause has become a reversal.`
    } From the last close that's ${r.upside_pct >= 0 ? '+' : ''}${r.upside_pct}% to the target against ${String(r.risk_pct).replace('-', '−')}% to the stop${rr != null ? `, about ${rr.toFixed(1)} : 1 reward to risk` : ''}.`,
  })
  let record = "The app hasn't measured this pattern's record yet."
  if (stat && stat.base_target_pct != null && stat.edge != null) {
    const e = stat.edge
    const read =
      e >= edgeMin
        ? `that's ${e.toFixed(1)} points better than random, a real edge.`
        : e <= -edgeMin
          ? `that's ${Math.abs(e).toFixed(1)} points worse than random.`
          : `about the same (${e >= 0 ? '+' : ''}${e.toFixed(1)} points), so the shape itself adds no measurable edge. The odds come from the target and stop distances, not the pattern.`
    record = `Measured on ${stat.n.toLocaleString()} past ${r.name.toLowerCase()} breakouts in the saved charts: the target came first ${stat.target_pct}% of the time and the stop ${stat.stop_pct}%${stat.median_days != null ? ` (a target took ${stat.median_days} bars, median)` : ''}. Random days on the same stocks with the same target and stop distances hit the target ${stat.base_target_pct}% of the time, ${read}`
  }
  out.push({
    title: 'How Often It Works',
    body: `${record} A target is a guide for where to take profit, not a forecast or a deadline. Size the trade from the stop, not the target.`,
  })
  return out
}

export function PatternExplain({ r, stat, edgeMin = 5 }: { r: PatternMatchRow; stat?: PatternStat; edgeMin?: number }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, () => setOpen(false), { active: open, scroll: false })
  const bull = r.direction === 'bullish'
  const lvl = levelName(r.pattern, r.direction)
  const chip = 'inline-flex items-center gap-1.5 whitespace-nowrap'
  const sw = (c: string, dash = false) => (
    <span className="inline-block h-0 w-4 border-t-2" style={{ borderColor: c, borderStyle: dash ? 'dashed' : 'solid' }} />
  )
  return (
    <div ref={box} className="relative mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
      <span className={chip}>{sw('#60a5fa')}Pattern</span>
      <span className={chip}>{sw('#e5e7eb', true)}{lvl} <b className="text-ink">{n(r.breakout)}</b></span>
      <span className={chip}>
        <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ background: bull ? '#22c55e40' : '#ef444440', border: `1px solid ${bull ? '#22c55e' : '#ef4444'}` }} />
        Target <b className={bull ? 'text-up' : 'text-down'}>{n(r.target)}</b>
      </span>
      <span className={chip}>{sw('#f97316', true)}Stop <b className="text-ink">{n(r.stop)}</b></span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="ml-auto rounded-full border border-brand/50 px-2.5 py-0.5 font-semibold text-brand hover:bg-brand/10"
        aria-expanded={open}
      >
        Why This Target?
      </button>
      {open && (
        <div className="ui-rise absolute right-0 top-full z-30 mt-1.5 max-h-[70vh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-edge bg-surface p-4 text-xs text-ink shadow-2xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">How {r.name} Levels Are Worked Out</h4>
            <button type="button" onClick={() => setOpen(false)} className="text-ink-muted hover:text-ink" aria-label="Close">✕</button>
          </div>
          <ol className="space-y-2.5">
            {steps(r, stat, edgeMin).map((s, i) => (
              <li key={s.title} className="flex gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[10px] font-bold text-brand">{i + 1}</span>
                <div className="min-w-0">
                  <div className="font-semibold">{s.title}</div>
                  <p className="mt-0.5 leading-relaxed text-ink-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}
