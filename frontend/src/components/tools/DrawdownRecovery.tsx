import { useEffect, useMemo, useState } from 'react'
import { getPositions } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { gainNeeded, spRecoveryFor, yearsToRecover } from '../../lib/drawdown'
import { displayCode } from '../../lib/format'
import type { Account, Position } from '../../types'
import { Field } from './GrowthProjector'

/* Tools → Drawdown Recovery: a -X% loss needs +Y% to get back, how long that
 * takes at a yearly return, how long the S&P really took (1928-2025), and the
 * gain each of your losing holdings needs to get back to cost. Inputs in
 * localStorage. */

interface Inputs {
  loss: number
  rate: number
}
const DEFAULTS: Inputs = { loss: 30, rate: 10 }
const COLOR = '#ef4444'
const LADDER = [10, 20, 30, 40, 50, 60, 70, 80, 90]
const pct = (v: number) => (Number.isFinite(v) ? `+${v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1)}%` : '∞')
const yrs = (v: number | null) => (v == null ? '—' : !Number.isFinite(v) ? 'never' : v < 1 ? `${Math.max(1, Math.round(v * 12))} mo` : `${v.toFixed(1)} yrs`)

export function DrawdownRecovery({ account }: { account: Account }) {
  const [stored, setStored] = useLocalState<Inputs>('tools.drawdown.inputs', DEFAULTS)
  const inp = { ...DEFAULTS, ...stored }
  const set = (p: Partial<Inputs>) => setStored((s) => ({ ...DEFAULTS, ...s, ...p }))
  const need = gainNeeded(inp.loss)
  const time = yearsToRecover(inp.loss, inp.rate)
  const sp = useMemo(() => spRecoveryFor(inp.loss), [inp.loss])

  const [held, setHeld] = useState<Position[]>([])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(ps.filter((p) => p.qty > 0 && (p.pl_ratio ?? 0) < 0)))
      .catch(() => setHeld([]))
  }, [account])
  const losers = [...held].sort((a, b) => (a.pl_ratio ?? 0) - (b.pl_ratio ?? 0))
  const priv = account === 'real' ? { 'data-private': true } : {}
  const maxNeed = gainNeeded(90)

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <Field label="Loss" value={inp.loss} onChange={(v) => set({ loss: Math.min(99, v) })} suffix="%" max={99} step={1} slider={[1, 95, 1]} chips={[10, 20, 30, 50].map((v) => ({ v, label: `-${v}%` }))} help="How far it fell, from the high (or from your cost)." />
        <Field label="Yearly Return" value={inp.rate} onChange={(v) => set({ rate: v })} suffix="%" step={0.5} slider={[1, 30, 0.5]} chips={[{ v: 7, label: '7% real' }, { v: 10, label: 'S&P 10%' }, { v: 15, label: '15%' }]} help="What the money earns while it climbs back. The S&P has averaged about 10% a year since 1928 (about 7% after inflation)." />
        <p className="text-[11.5px] leading-relaxed text-ink-muted">
          Losses and gains aren&apos;t symmetric: a fall is a % of a bigger number than the climb back. That&apos;s why cutting losers early matters more the deeper they go.
        </p>
      </section>

      <section className="ui-rise order-first space-y-4 lg:order-none" style={{ animationDelay: '60ms' }}>
        <div className="relative overflow-hidden rounded-2xl border bg-surface p-5" style={{ borderColor: `${COLOR}55`, boxShadow: `0 0 0 1px ${COLOR}1a, 0 18px 40px -28px ${COLOR}` }}>
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-25 blur-3xl" style={{ background: COLOR }} />
          <div className="relative space-y-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">A −{inp.loss}% Loss Needs</div>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-4xl font-bold tabular-nums text-ink">{pct(need)}</span>
                <span className="text-[14px] font-semibold text-ink-2">to get back to even</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {[
                { k: `At ${inp.rate}% A Year`, v: yrs(time), sub: 'to climb back' },
                { k: 'S&P Took (Median)', v: yrs(sp.median), sub: sp.episodes.length ? `${sp.episodes.length} fall${sp.episodes.length === 1 ? '' : 's'} this deep since 1928` : 'never fell this far (year-end)' },
                { k: 'S&P Longest', v: yrs(sp.longest), sub: sp.longest != null ? 'peak to new high' : '—' },
              ].map((t) => (
                <div key={t.k} className="rounded-xl border border-hairline bg-page/40 px-3 py-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                  <div className="text-[17px] font-bold tabular-nums text-ink">{t.v}</div>
                  <div className="text-[11px] text-ink-muted">{t.sub}</div>
                </div>
              ))}
            </div>
            {/* the asymmetry ladder: loss vs the gain that undoes it */}
            <div className="space-y-1">
              {LADDER.map((l) => {
                const g = gainNeeded(l)
                const on = Math.abs(l - inp.loss) < 5
                return (
                  <button key={l} type="button" onClick={() => set({ loss: l })} className={`grid w-full cursor-pointer grid-cols-[3.2rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-1 py-0.5 text-left transition ${on ? 'bg-page' : 'hover:bg-page/50'}`}>
                    <span className="text-right text-[12px] font-semibold tabular-nums text-down">−{l}%</span>
                    <span className="relative h-2.5 overflow-hidden rounded-full bg-page/70">
                      <span className="home-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(2, Math.sqrt(g / maxNeed) * 100)}%`, background: on ? COLOR : `${COLOR}88` }} />
                    </span>
                    <span className="text-[12px] font-semibold tabular-nums text-up">{pct(g)}</span>
                  </button>
                )
              })}
              <p className="pt-1 text-[10.5px] text-ink-muted">Bar length is on a square-root scale so −90% (+900%) still fits.</p>
            </div>
          </div>
        </div>

        {sp.episodes.length > 0 && (
          <div className="rounded-2xl border border-hairline bg-surface p-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">S&amp;P 500 Falls Of {inp.loss}% Or More (Year-End, Total Return)</p>
            <ul className="space-y-1 text-[12.5px]">
              {sp.episodes.map((e) => (
                <li key={e.peakYear} className="flex items-center gap-3">
                  <span className="w-24 tabular-nums text-ink-2">{e.peakYear}–{e.troughYear}</span>
                  <span className="w-16 font-semibold tabular-nums text-down">−{e.depthPct.toFixed(0)}%</span>
                  <span className="text-ink-muted">{e.recoveredYear ? `back by ${e.recoveredYear} (${e.years} yrs)` : 'not back yet'}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[10.5px] text-ink-muted">Year-end values with dividends reinvested (Damodaran, NYU Stern). Falls inside a year (2020&apos;s −34%) don&apos;t show.</p>
          </div>
        )}

        <div className="rounded-2xl border border-hairline bg-surface p-4" {...priv}>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Your Holdings Below Cost</p>
          {losers.length === 0 ? (
            <p className="text-[12.5px] text-ink-muted">None of your {account} holdings is below its cost.</p>
          ) : (
            <ul className="space-y-1 text-[12.5px]">
              {losers.map((p) => {
                const loss = -(p.pl_ratio ?? 0)
                return (
                  <li key={p.code} className="flex items-center gap-3">
                    <a href={stockHref(p.code, account)} className="w-20 font-semibold text-ink ticker-link">{displayCode(p.code)}</a>
                    <span className="w-16 tabular-nums text-down">−{loss.toFixed(1)}%</span>
                    <span className="w-20 font-semibold tabular-nums text-up">{pct(gainNeeded(loss))}</span>
                    <span className="text-ink-muted">{yrs(yearsToRecover(loss, inp.rate))} at {inp.rate}%</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
