import { useEffect, useMemo, useState } from 'react'
import { getCorrelation, getPositions, type CorrelationResult } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, Position } from '../../types'

/* Tools → Diversification: how your holdings move together, from the saved
 * daily candles (no moomoo call). A correlation heat map, each name's
 * volatility, the portfolio's volatility at today's weights, and how much the
 * mix cuts risk vs holding the same names as if they moved as one. */

const COLOR = '#6366f1'
const RANGES = [
  { d: 180, label: '6M' },
  { d: 365, label: '1Y' },
  { d: 1095, label: '3Y' },
]
const HIGH = 0.7

/** -1 blue · 0 grey · +1 red: red = moves as one (less diversification). */
function cellColor(v: number) {
  const a = Math.min(1, Math.abs(v))
  return v >= 0 ? `rgba(239, 68, 68, ${0.12 + a * 0.68})` : `rgba(59, 130, 246, ${0.12 + a * 0.68})`
}

export function Correlation({ account }: { account: Account }) {
  const [days, setDays] = useLocalState<number>('tools.corr.days', 365)
  const [withSpy, setWithSpy] = useLocalState<boolean>('tools.corr.spy', true)
  const [held, setHeld] = useState<Position[] | null>(null)
  const [res, setRes] = useState<CorrelationResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(ps.filter((p) => p.qty > 0 && (p.market_val ?? 0) > 0)))
      .catch(() => setHeld([]))
  }, [account])
  const codes = useMemo(() => {
    const cs = [...(held ?? [])].sort((a, b) => (b.market_val ?? 0) - (a.market_val ?? 0)).slice(0, 20).map((p) => p.code)
    return withSpy && !cs.includes('US.SPY') ? [...cs, 'US.SPY'] : cs
  }, [held, withSpy])
  useEffect(() => {
    if (codes.length < 2) return
    setErr(null)
    getCorrelation(codes, days)
      .then(setRes)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [codes, days])

  const weights = useMemo(() => {
    const mv = new Map((held ?? []).map((p) => [p.code, p.market_val ?? 0]))
    const names = (res?.codes ?? []).filter((c) => mv.has(c))
    const sum = names.reduce((s, c) => s + (mv.get(c) ?? 0), 0) || 1
    return new Map(names.map((c) => [c, (mv.get(c) ?? 0) / sum]))
  }, [held, res])
  const port = useMemo(() => {
    if (!res || !res.cov.length) return null
    const w = res.codes.map((c) => weights.get(c) ?? 0)
    let v = 0
    for (let i = 0; i < w.length; i++) for (let j = 0; j < w.length; j++) v += w[i] * w[j] * res.cov[i][j]
    const vol = Math.sqrt(Math.max(0, v))
    const naive = res.codes.reduce((s, c, i) => s + w[i] * (res.vol[c] ?? 0), 0) // as if they all moved as one
    return { vol, naive, cut: naive > 0 ? (1 - vol / naive) * 100 : 0 }
  }, [res, weights])
  const pairs = useMemo(() => {
    if (!res) return []
    const out: { a: string; b: string; v: number }[] = []
    res.codes.forEach((a, i) => res.codes.forEach((b, j) => j > i && a !== 'US.SPY' && b !== 'US.SPY' && out.push({ a, b, v: res.corr[i][j] })))
    return out.sort((x, y) => y.v - x.v)
  }, [res])
  const priv = account === 'real' ? { 'data-private': true } : {}

  if (held === null) return <div className="h-40 animate-pulse rounded-2xl bg-surface" />
  if ((held ?? []).length < 2) return <p className="rounded-2xl border border-hairline bg-surface p-5 text-[13px] text-ink-muted">Correlation needs at least two {account} holdings.</p>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5" role="group" aria-label="Window">
          {RANGES.map((r) => (
            <button key={r.d} type="button" aria-pressed={days === r.d} onClick={() => setDays(r.d)} className={`cursor-pointer rounded-md px-2.5 py-0.5 text-[12px] font-semibold transition ${days === r.d ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink-2'}`}>
              {r.label}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
          <input type="checkbox" checked={withSpy} onChange={(e) => setWithSpy(e.target.checked)} className="accent-[color:var(--color-brand)]" /> Compare with SPY
        </label>
        {res && res.days > 0 && <span className="text-[11.5px] text-ink-muted">{res.days} shared trading days{res.from ? `, ${res.from} to ${res.to}` : ''}</span>}
      </div>
      {err && <p className="text-[12.5px] text-down">{err}</p>}
      {res?.note && <p className="text-[12.5px] text-warn">{res.note}</p>}
      {res && res.missing.length > 0 && (
        <p className="text-[11.5px] text-ink-muted">Left out (under 40 days of saved history): {res.missing.map(displayCode).join(', ')}. Opening a stock&apos;s page saves its chart.</p>
      )}

      {res && res.corr.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <div className="ui-rise overflow-x-auto rounded-2xl border border-hairline bg-surface p-4">
            <table className="border-separate border-spacing-0.5 text-[11px]">
              <thead>
                <tr>
                  <th />
                  {res.codes.map((c) => (
                    <th key={c} className="px-1 pb-1 font-semibold text-ink-2">
                      <span className="block max-w-[3.5rem] truncate">{displayCode(c)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {res.codes.map((a, i) => (
                  <tr key={a}>
                    <th className="pr-2 text-right font-semibold text-ink-2">{displayCode(a)}</th>
                    {res.codes.map((b, j) => {
                      const v = res.corr[i][j]
                      return (
                        <td
                          key={b}
                          title={i === j ? displayCode(a) : `${displayCode(a)} vs ${displayCode(b)}\nCorrelation: ${v.toFixed(2)}`}
                          className="h-9 w-12 rounded text-center font-semibold tabular-nums text-ink"
                          style={{ background: i === j ? 'transparent' : cellColor(v) }}
                        >
                          {i === j ? '' : v.toFixed(2)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex items-center gap-2 text-[10.5px] text-ink-muted">
              <span>−1 move opposite</span>
              <span className="h-2 w-40 rounded-full" style={{ background: `linear-gradient(90deg, ${cellColor(-1)}, ${cellColor(0)}, ${cellColor(1)})` }} />
              <span>+1 move as one</span>
            </div>
          </div>

          <div className="space-y-3" {...priv}>
            {port && (
              <div className="relative overflow-hidden rounded-2xl border bg-surface p-4" style={{ borderColor: `${COLOR}55` }}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Portfolio Volatility</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-bold tabular-nums text-ink">{port.vol.toFixed(1)}%</span>
                  <span className="text-[12px] text-ink-muted">a year, at today&apos;s weights</span>
                </div>
                <p className="mt-1 text-[12px] text-ink-2">
                  Mixing cuts it <b className="tabular-nums text-up">{port.cut.toFixed(0)}%</b> below the {port.naive.toFixed(1)}% you&apos;d have if they all moved as one
                  {res.vol['US.SPY'] != null && (
                    <>
                      {' '}· SPY: <b className="tabular-nums">{res.vol['US.SPY'].toFixed(1)}%</b>
                    </>
                  )}
                </p>
              </div>
            )}
            <div className="rounded-2xl border border-hairline bg-surface p-4">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Move As One (Over {HIGH})</p>
              {pairs.filter((p) => p.v > HIGH).length === 0 ? (
                <p className="text-[12.5px] text-ink-muted">No two holdings are that tied together. Good spread.</p>
              ) : (
                <ul className="space-y-1 text-[12.5px]">
                  {pairs.filter((p) => p.v > HIGH).slice(0, 8).map((p) => (
                    <li key={p.a + p.b} className="flex items-center gap-2">
                      <span className="font-semibold text-ink">{displayCode(p.a)}</span>
                      <span className="text-ink-muted">+</span>
                      <span className="font-semibold text-ink">{displayCode(p.b)}</span>
                      <span className="ml-auto font-semibold tabular-nums text-down">{p.v.toFixed(2)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-[11px] text-ink-muted">Pairs this tied behave like one bigger position: a bad day hits both.</p>
            </div>
            <div className="rounded-2xl border border-hairline bg-surface p-4">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Volatility, A Year</p>
              <ul className="space-y-1 text-[12.5px]">
                {[...res.codes].sort((a, b) => (res.vol[b] ?? 0) - (res.vol[a] ?? 0)).map((c) => (
                  <li key={c} className="flex items-center gap-2">
                    <span className="w-16 font-semibold text-ink">{displayCode(c)}</span>
                    <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-page/70">
                      <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, res.vol[c] ?? 0)}%`, background: `${COLOR}cc` }} />
                    </span>
                    <span className="w-12 text-right tabular-nums text-ink-2">{(res.vol[c] ?? 0).toFixed(0)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
