import { useMemo } from 'react'
import { useLocalState } from '../../hooks/usePersistentState'
import { fire } from '../../lib/fire'
import { Field } from './GrowthProjector'

/* Tools → FIRE Number: the nest egg that pays your yearly spending at a safe
 * withdrawal rate (25x at 4%), Lean / Fat versions, how many years until your
 * savings get there, and Coast FIRE (enough today to stop adding). All in
 * today's money, on a real (after-inflation) return. Inputs in localStorage. */

interface Inputs {
  spending: number
  rate: number
  savings: number
  monthly: number
  real: number
  age: number
  retireAge: number
}
const DEFAULTS: Inputs = { spending: 40000, rate: 4, savings: 50000, monthly: 1500, real: 7, age: 30, retireAge: 60 }
const COLOR = '#f59e0b'
const usd = (v: number) => (Number.isFinite(v) ? `$${Math.round(v).toLocaleString()}` : '∞')
const short = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`)

export function FireNumber() {
  const [stored, setStored] = useLocalState<Inputs>('tools.fire.inputs', DEFAULTS)
  const inp = { ...DEFAULTS, ...stored }
  const set = (p: Partial<Inputs>) => setStored((s) => ({ ...DEFAULTS, ...s, ...p }))
  const r = useMemo(
    () => fire({ spending: inp.spending, ratePct: inp.rate, savings: inp.savings, monthly: inp.monthly, realReturnPct: inp.real, age: inp.age, retireAge: inp.retireAge }),
    [inp.spending, inp.rate, inp.savings, inp.monthly, inp.real, inp.age, inp.retireAge],
  )
  const progress = Math.min(1, inp.savings / r.target)

  // the path chart: savings by year vs the target line
  const W = 600
  const H = 180
  const maxY = Math.max(r.target * 1.1, ...r.path.map((p) => p.value))
  const maxX = Math.max(1, r.path[r.path.length - 1].year)
  const x = (yr: number) => (yr / maxX) * W
  const y = (v: number) => H - (v / maxY) * H
  const line = r.path.map((p, i) => `${i ? 'L' : 'M'}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(r.path[r.path.length - 1].year).toFixed(1)},${H} L0,${H} Z`

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <Field label="Yearly Spending" value={inp.spending} onChange={(v) => set({ spending: v })} prefix="$" step={1000} help="What you'd spend a year once retired, in today's money." />
        <Field label="Withdrawal Rate" value={inp.rate} onChange={(v) => set({ rate: Math.max(0.5, v) })} suffix="%" step={0.25} chips={[{ v: 3.5, label: '3.5% safer' }, { v: 4, label: '4% rule' }]} help="The share of the pot you take out each year. 4% (the Trinity study) lasted 30 years in almost every US history window; 3.5% is safer for an early, longer retirement." />
        <Field label="Invested Now" value={inp.savings} onChange={(v) => set({ savings: v })} prefix="$" step={1000} />
        <Field label="Added Each Month" value={inp.monthly} onChange={(v) => set({ monthly: v })} prefix="$" step={100} />
        <Field label="Real Return" value={inp.real} onChange={(v) => set({ real: v })} suffix="%" step={0.5} chips={[{ v: 5, label: '5%' }, { v: 7, label: 'S&P 7%' }]} help="A year, after inflation. The S&P has made about 7% a year above inflation since 1928, so every number here is in today's money." />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Your Age" value={inp.age} onChange={(v) => set({ age: Math.round(v) })} step={1} />
          <Field label="Retire By" value={inp.retireAge} onChange={(v) => set({ retireAge: Math.round(v) })} step={1} help="For Coast FIRE: the age you'd stop working anyway." />
        </div>
      </section>

      <section className="ui-rise order-first space-y-4 lg:order-none" style={{ animationDelay: '60ms' }}>
        <div className="relative overflow-hidden rounded-2xl border bg-surface p-5" style={{ borderColor: `${COLOR}55`, boxShadow: `0 0 0 1px ${COLOR}1a, 0 18px 40px -28px ${COLOR}` }}>
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-25 blur-3xl" style={{ background: COLOR }} />
          <div className="relative space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Your FIRE Number</div>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-4xl font-bold tabular-nums text-ink">{usd(r.target)}</span>
                <span className="text-[14px] font-semibold text-ink-2">
                  = {usd(inp.spending)} ÷ {inp.rate}% ({(100 / inp.rate).toFixed(0)}× a year&apos;s spending)
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-page/70">
                  <span className="home-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${progress * 100}%`, background: COLOR }} />
                </span>
                <span className="text-[12px] font-semibold tabular-nums text-ink-2">{(progress * 100).toFixed(0)}% there</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { k: 'Years To FIRE', v: r.years == null ? '70+' : r.years === 0 ? 'Now' : r.years.toFixed(1), sub: r.fireAge != null ? `at age ${Math.floor(r.fireAge)}` : 'add more or spend less', c: r.years != null ? 'text-up' : 'text-warn' },
                { k: 'Coast FIRE', v: short(r.coast), sub: r.coastReached ? 'reached: you could stop adding' : `needed today to reach it by ${inp.retireAge}`, c: r.coastReached ? 'text-up' : 'text-ink' },
                { k: 'Lean FIRE', v: short(r.lean), sub: `${usd(inp.spending * 0.75)} a year`, c: 'text-ink' },
                { k: 'Fat FIRE', v: short(r.fat), sub: `${usd(inp.spending * 1.5)} a year`, c: 'text-ink' },
              ].map((t) => (
                <div key={t.k} className="rounded-xl border border-hairline bg-page/40 px-3 py-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                  <div className={`text-[17px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
                  <div className="text-[11px] text-ink-muted">{t.sub}</div>
                </div>
              ))}
            </div>
            <div>
              <svg viewBox={`0 0 ${W} ${H + 18}`} className="h-auto w-full" role="img" aria-label="Savings path to the FIRE number">
                <defs>
                  <linearGradient id="fire-fill" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={COLOR} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={COLOR} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <line x1={0} x2={W} y1={y(r.target)} y2={y(r.target)} stroke="#22c55e" strokeDasharray="5 4" strokeWidth={1.5} />
                <text x={4} y={y(r.target) - 5} fontSize={11} fill="#22c55e">FIRE {short(r.target)}</text>
                <path d={area} fill="url(#fire-fill)" />
                <path d={line} fill="none" stroke={COLOR} strokeWidth={2.2} />
                {r.years != null && r.years > 0 && <circle cx={x(r.years)} cy={y(r.target)} r={4.5} fill="#22c55e" />}
                {[0, Math.round(maxX / 2), maxX].map((t, i) => (
                  <text key={t} x={x(t)} y={H + 14} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} fontSize={10.5} fill="currentColor" className="text-ink-muted">
                    {t === 0 ? 'Now' : `${t} yrs`}
                  </text>
                ))}
              </svg>
              <p className="text-[10.5px] text-ink-muted">Savings in today&apos;s money, growing at {inp.real}% a year real plus {usd(inp.monthly)} a month.</p>
            </div>
          </div>
        </div>
        <p className="px-1 text-[11.5px] leading-relaxed text-ink-muted">
          <b className="text-ink-2">Lean FIRE</b> covers a frugal 75% of your spending, <b className="text-ink-2">Fat FIRE</b> 150%. <b className="text-ink-2">Coast FIRE</b> is the amount that, left alone, grows to your FIRE number by your retire age, so from there your job only has to cover today&apos;s bills.
        </p>
      </section>
    </div>
  )
}
