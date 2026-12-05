import { useEffect, useMemo, useState } from 'react'
import { getOracleCompare, getPositions, getWatchlists } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useLocalState } from '../../hooks/usePersistentState'
import { useSortBy } from '../../hooks/useSortBy'
import type { Account, OracleCompareRow, Valuation } from '../../types'
import { SortTh } from '../ui/SortTh'
import { TickerLogo } from '../ui/TickerLogo'

/* Fair Value → Quality Compare: every stock opened on ValueSource side by
 * side (it builds up as you open more there). Ranks, Piotroski F, Altman Z,
 * margins and ROIC now vs their 5-year average, 5-year growth, P/E and PEG,
 * with the fair-value gap from the table above. Saved data only. */

type Col = 'symbol' | 'disc' | 'q' | 'f' | 'z' | 'gm' | 'opm' | 'roic' | 'rev5' | 'eps5' | 'fcf5' | 'fpe' | 'peg'

const n1 = (v: number | null, dp = 1) => (v == null ? '—' : v.toFixed(dp))
const p0 = (v: number | null) => (v == null ? '—' : `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(0)}%`)

function Trend({ now, avg }: { now: number | null; avg: number | null }) {
  if (now == null) return <span className="text-ink-muted">—</span>
  const d = avg == null ? null : now - avg
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap" title={avg == null ? undefined : `5-year average ${avg.toFixed(1)}%`}>
      <span className="text-ink">{now.toFixed(0)}%</span>
      {d != null && <span className={`text-[10.5px] font-semibold ${d >= 0 ? 'text-up' : 'text-down'}`}>{d >= 0 ? '▲' : '▼'}</span>}
    </span>
  )
}

export function QualityCompare({ rows, account }: { rows: Valuation[]; account: Account }) {
  const [data, setData] = useState<OracleCompareRow[] | null>(null)
  const [mine, setMine] = useState<Set<string> | null>(null)
  const [onlyMine, setOnlyMine] = useLocalState<boolean>('valuation.compare.mine', false)
  const [all, setAll] = useState(false)
  useEffect(() => {
    getOracleCompare().then(setData).catch(() => setData([]))
  }, [])
  useEffect(() => {
    if (!onlyMine || mine) return
    Promise.all([getWatchlists().catch(() => []), getPositions(account).catch(() => [])]).then(([g, p]) =>
      setMine(new Set([...g.flatMap((x) => x.items.map((i) => i.code.split('.').pop() as string)), ...p.map((x) => x.code.split('.').pop() as string)])),
    )
  }, [onlyMine, mine, account])

  const disc = useMemo(() => new Map(rows.map((r) => [r.symbol, r.discount_pct])), [rows])
  const shown = useMemo(
    () => (data ?? []).filter((r) => !onlyMine || !mine || mine.has(r.symbol)),
    [data, onlyMine, mine],
  )
  const sort = useSortBy<OracleCompareRow, Col>(
    shown,
    {
      symbol: (r) => r.symbol,
      disc: (r) => (disc.get(r.symbol) == null ? null : -(disc.get(r.symbol) as number)),
      q: (r) => r.high_count,
      f: (r) => r.f_score,
      z: (r) => r.z_score,
      gm: (r) => r.gm,
      opm: (r) => r.opm,
      roic: (r) => r.roic,
      rev5: (r) => r.rev5,
      eps5: (r) => r.eps5,
      fcf5: (r) => r.fcf5,
      fpe: (r) => (r.fpe == null || r.fpe <= 0 ? null : -r.fpe),
      peg: (r) => (r.peg == null || r.peg <= 0 ? null : -r.peg),
    },
    'q',
  )
  const th = 'px-2 py-1.5 font-semibold'
  if (data == null) return <div className="h-40 animate-pulse rounded-xl bg-page/50" />
  if (data.length === 0)
    return <p className="text-[12.5px] text-ink-muted">Open stocks on ValueSource with the capture extension and they line up here, side by side.</p>
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12px] text-ink-muted">
          {shown.length} of the {data.length} stocks opened on ValueSource. Click a header to rank by it; ▲ / ▼ = better / worse than its own 5-year average.
        </p>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} className="accent-brand" />
          My Names Only
        </label>
      </div>
      <div className="overflow-x-auto rounded-xl border border-hairline">
        <table className="w-full text-xs tabular-nums">
          <thead className="border-b border-hairline bg-page/60 text-left text-ink-muted">
            <tr>
              <SortTh label="Symbol" k="symbol" sort={sort} className={th} />
              <SortTh label="Disc / Prem" k="disc" sort={sort} className={`${th} text-right`} align="right" title="Price vs ValueSource fair value (− = below). Sorted cheapest first." />
              <SortTh label="Quality" k="q" sort={sort} className={th} title="Core QRANK ranks that are High, of 4 (Predictability, Profitability, Growth, Financial Strength)" />
              <SortTh label="F" k="f" sort={sort} className={`${th} text-right`} align="right" title="Piotroski F-Score, 0-9" />
              <SortTh label="Z" k="z" sort={sort} className={`${th} text-right`} align="right" title="Altman Z: over 3 safe, under 1.8 distress" />
              <SortTh label="Gross M" k="gm" sort={sort} className={th} />
              <SortTh label="Op M" k="opm" sort={sort} className={th} />
              <SortTh label="ROIC" k="roic" sort={sort} className={th} />
              <SortTh label="Rev 5Y" k="rev5" sort={sort} className={`${th} text-right`} align="right" title="Revenue growth a year over 5 years" />
              <SortTh label="EPS 5Y" k="eps5" sort={sort} className={`${th} text-right`} align="right" />
              <SortTh label="FCF 5Y" k="fcf5" sort={sort} className={`${th} text-right`} align="right" />
              <SortTh label="Fwd P/E" k="fpe" sort={sort} className={`${th} text-right`} align="right" title="Sorted cheapest first" />
              <SortTh label="PEG" k="peg" sort={sort} className={`${th} text-right`} align="right" title="P/E ÷ growth: under 1 is cheap for its growth. Sorted cheapest first." />
            </tr>
          </thead>
          <tbody>
            {(all ? sort.sorted : sort.sorted.slice(0, 12)).map((r) => {
              const d = disc.get(r.symbol) ?? null
              return (
                <tr key={r.symbol} className="border-b border-hairline/60 hover:bg-page/50">
                  <td className="px-2 py-1.5">
                    <a href={stockHref(`US.${r.symbol}`, account)} className="flex items-center gap-1.5 font-semibold text-ink ticker-link">
                      <TickerLogo symbol={r.symbol} size={16} />
                      {r.symbol}
                      {r.high_quality && <span className="rounded bg-up/15 px-1 text-[9.5px] font-semibold uppercase text-up">HQ</span>}
                    </a>
                  </td>
                  <td className={`px-2 py-1.5 text-right font-semibold ${d == null ? 'text-ink-muted' : d <= -10 ? 'text-up' : d >= 10 ? 'text-down' : 'text-ink-2'}`}>
                    {d == null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(0)}%`}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${r.high_quality ? 'bg-up/15 text-up' : r.high_count >= 2 ? 'bg-warn/15 text-warn' : 'bg-page text-ink-muted'}`}>
                      {r.high_count}/4
                    </span>
                    <span className="ml-1 whitespace-nowrap text-[10.5px] text-ink-muted">{r.moat === 'WIDE' ? 'wide' : r.moat === 'NARROW' ? 'narrow' : 'no moat'}</span>
                  </td>
                  <td className={`px-2 py-1.5 text-right ${r.f_score == null ? 'text-ink-muted' : r.f_score >= 7 ? 'text-up' : r.f_score <= 3 ? 'text-down' : 'text-ink-2'}`}>{n1(r.f_score, 0)}</td>
                  <td className={`px-2 py-1.5 text-right ${r.z_score == null ? 'text-ink-muted' : r.z_score > 3 ? 'text-up' : r.z_score < 1.8 ? 'text-down' : 'text-warn'}`}>{n1(r.z_score)}</td>
                  <td className="px-2 py-1.5"><Trend now={r.gm} avg={r.gm5} /></td>
                  <td className="px-2 py-1.5"><Trend now={r.opm} avg={r.opm5} /></td>
                  <td className="px-2 py-1.5"><Trend now={r.roic} avg={r.roic5} /></td>
                  {[r.rev5, r.eps5, r.fcf5].map((v, i) => (
                    <td key={i} className={`px-2 py-1.5 text-right ${v == null ? 'text-ink-muted' : v >= 0 ? 'text-up' : 'text-down'}`}>{p0(v)}</td>
                  ))}
                  <td className="px-2 py-1.5 text-right text-ink-2">{r.fpe == null || r.fpe <= 0 ? '—' : r.fpe.toFixed(1)}</td>
                  <td className={`px-2 py-1.5 text-right ${r.peg == null || r.peg <= 0 ? 'text-ink-muted' : r.peg < 1 ? 'text-up' : r.peg > 2 ? 'text-down' : 'text-ink-2'}`}>
                    {r.peg == null || r.peg <= 0 ? '—' : r.peg.toFixed(2)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {sort.sorted.length > 12 && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="cursor-pointer rounded-lg border border-hairline px-3 py-1 text-[12px] font-semibold text-ink-2 transition hover:border-edge hover:text-ink"
        >
          {all ? 'Show Top 12' : `Show All ${sort.sorted.length}`}
        </button>
      )}
    </div>
  )
}
