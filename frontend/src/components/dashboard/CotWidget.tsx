import { useEffect, useMemo, useState } from 'react'
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fresh, getCot, getCotDetail } from '../../api/client'
import type { CotDetail, CotGroup, CotPoint, CotRead, CotSummary } from '../../types'
import { displayCode } from '../../lib/format'
import { InfoTip } from '../ui/Tooltip'
import { useInWidget } from './widgetContext'

/* Futures Positioning: who holds the big US futures markets, from the CFTC's
 * weekly Commitments of Traders report (services/cot_service.py). Commercials
 * ("big money" hedgers / dealers) in blue, small traders (retail) in purple,
 * each in its own pane like TradingView's flow indicators, under the proxy
 * ETF's price. The read is the extremes: each group's 3-year COT Index. */

const BIG = '#3987e5'
const RETAIL = '#a77be0'
const LARGE = '#d6a03a'
const PRICE = '#c9c7c0'
const INK_MUTED = '#898781'
const HAIRLINE = '#2c2c2a'
const SURFACE = '#1a1a19'
const INDEX_WEEKS = 156

const TIP = `Commitments of Traders: the CFTC's weekly count of who holds each US futures market, as of Tuesday, published Friday.
Commercials: hedgers, banks and producers - the big money. They tend to buy weakness and sell strength.
Large Specs: hedge funds and CTAs, mostly trend followers.
Small Traders: positions too small to report - retail.
Net: long minus short contracts.
COT Index: where today's net sits in its own 3-year range (0 = most short, 100 = most long). Above 90 or below 10 is an extreme.
How to read it: the extremes matter, not the direction. Commercials at an extreme long while retail is extreme short has often come near lows (and the reverse near highs).
Caveat: weekly and 3 days old, and commercial shorts are often hedges, not bets. A backdrop, not a timing signal.`

const RANGES = [
  { label: '1Y', years: 1 },
  { label: '3Y', years: 3 },
  { label: '5Y', years: 5 },
  { label: '10Y', years: 10 },
] as const

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const mdy = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`
const tick = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ’${d.slice(2, 4)}`
const contracts = (v: number | null | undefined, signed = false) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : signed && v > 0 ? '+' : ''
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(2)}M`
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`
  return `${s}${a.toFixed(0)}`
}

const GROUPS: { g: CotGroup; label: string; who: string; color: string }[] = [
  { g: 'comm', label: 'Commercials', who: 'Big Money', color: BIG },
  { g: 'large', label: 'Large Specs', who: 'Funds', color: LARGE },
  { g: 'small', label: 'Small Traders', who: 'Retail', color: RETAIL },
]

function ExtremeBadge({ r }: { r: CotRead }) {
  if (!r.extreme) return null
  return (
    <span className={`rounded px-1 py-px text-[9.5px] font-bold uppercase tracking-wide ${r.extreme === 'high' ? 'bg-up/15 text-up' : 'bg-down/15 text-down'}`}>
      {r.extreme === 'high' ? '3Y High' : '3Y Low'}
    </span>
  )
}

function ReadTile({ label, who, color, r }: { label: string; who: string; color: string; r: CotRead }) {
  const idx = r.index
  return (
    <div className="min-w-0 rounded-lg border border-hairline bg-page/50 px-2.5 py-1.5">
      <div className="flex items-center gap-1.5">
        <i className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
        <p className="truncate text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{who}</p>
      </div>
      <p className="truncate text-[10.5px] text-ink-muted">{label}</p>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
        <p className={`text-[15px] font-semibold tabular-nums ${r.net >= 0 ? 'text-up' : 'text-down'}`}>{contracts(r.net, true)}</p>
        <ExtremeBadge r={r} />
      </div>
      <p className="truncate text-[11px] text-ink-muted">
        wk {contracts(r.change, true)}
      </p>
      {idx != null && (
        <div className="mt-1" title={`COT Index ${idx.toFixed(0)}: where this net position sits in its 3-year range`}>
          <div className="relative h-1.5 rounded-full bg-page">
            <div className="absolute inset-y-0 left-0 w-[10%] rounded-l-full bg-down/25" />
            <div className="absolute inset-y-0 right-0 w-[10%] rounded-r-full bg-up/25" />
            <div className="absolute top-1/2 h-2.5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${idx}%`, background: color }} />
          </div>
          <p className="mt-0.5 text-[10px] tabular-nums text-ink-muted">COT Index {idx.toFixed(0)}</p>
        </div>
      )}
    </div>
  )
}

/** One pane: a group's net position with its current 3-year extreme bands. */
function NetPane({ data, k, color, name, band }: { data: CotPoint[]; k: 'comm' | 'small'; color: string; name: string; band: [number, number] | null }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
        <i className="inline-block h-0.5 w-3 rounded" style={{ background: color }} /> {name}, Net Contracts
      </p>
      <div className="h-28">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} syncId="cot" margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <XAxis dataKey="date" hide />
            <YAxis tickFormatter={(v: number) => contracts(v)} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={false} tickLine={false} width={48} domain={['auto', 'auto']} />
            <ReferenceLine y={0} stroke={HAIRLINE} />
            {band && <ReferenceLine y={band[0]} stroke="#d03b3b" strokeOpacity={0.5} strokeDasharray="3 3" />}
            {band && <ReferenceLine y={band[1]} stroke="#0ca30c" strokeOpacity={0.5} strokeDasharray="3 3" />}
            <Tooltip
              contentStyle={{ background: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 }}
              labelFormatter={(v) => mdy(String(v))}
              formatter={(v, _n, item) => {
                const idx = (item?.payload as CotPoint | undefined)?.[`${k}_idx`]
                return [`${contracts(Number(v), true)}${idx != null ? ` · index ${idx.toFixed(0)}` : ''}`, name]
              }}
            />
            <Line type="monotone" dataKey={k} stroke={color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** The 10% / 90% marks of the last 3 years' range: beyond them = extreme. */
function bandOf(points: CotPoint[], k: 'comm' | 'small'): [number, number] | null {
  const w = points.slice(-INDEX_WEEKS).map((p) => p[k])
  if (w.length < 26) return null
  const lo = Math.min(...w)
  const hi = Math.max(...w)
  return [lo + (hi - lo) * 0.1, hi - (hi - lo) * 0.1]
}

export function CotWidget() {
  const inWidget = useInWidget()
  const [sum, setSum] = useState<CotSummary | null>(null)
  const [key, setKey] = useState(() => {
    try {
      return localStorage.getItem('cot.market') || 'NQ'
    } catch {
      return 'NQ'
    }
  })
  const [years, setYears] = useState(5)
  const [detail, setDetail] = useState<CotDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let timer: number | undefined
    const load = (bypass: boolean) =>
      (bypass ? fresh(getCot) : getCot())
        .then((s) => {
          if (!alive) return
          setSum(s)
          // the server started fetching a newer weekly report: look again shortly
          if (s.refreshing) timer = window.setTimeout(() => void load(true), 20_000)
        })
        .catch((e) => alive && setErr(String(e?.message ?? e)))
    void load(false)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    let alive = true
    setDetail(null)
    // the fetch needs 3 extra years before the window for the first points' COT Index
    getCotDetail(key, years)
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && setErr(String(e?.message ?? e)))
    return () => {
      alive = false
    }
  }, [key, years, sum?.markets[0]?.date])

  const pick = (k: string) => {
    setKey(k)
    try {
      localStorage.setItem('cot.market', k)
    } catch {
      /* private mode */
    }
  }

  const series = detail?.series ?? []
  const bands = useMemo(() => ({ comm: bandOf(series, 'comm'), small: bandOf(series, 'small') }), [series])
  const market = sum?.markets.find((m) => m.key === key)

  const body = (
    <div className="flex min-w-0 flex-col gap-3">
      {/* market picker: a dot marks a market where big money or retail is at a 3-year extreme */}
      <div className="-mx-1 overflow-x-auto px-1">
        <div className="flex w-max gap-1.5 pb-0.5">
          {(sum?.markets ?? []).map((m) => {
            const hot = m.comm.extreme || m.small.extreme
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => pick(m.key)}
                title={`${m.name}${hot ? ` - at a 3-year extreme (${[m.comm.extreme && `commercials ${m.comm.extreme}`, m.small.extreme && `retail ${m.small.extreme}`].filter(Boolean).join(', ')})` : ''}`}
                className={`relative rounded-full border px-2.5 py-1 text-[12px] font-semibold transition ${
                  m.key === key ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:text-ink'
                }`}
              >
                {m.key}
                {hot && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-warn" />}
              </button>
            )
          })}
          {!sum && !err && Array.from({ length: 6 }, (_, i) => <span key={i} className="h-7 w-11 animate-pulse rounded-full bg-page/60" />)}
        </div>
      </div>

      {err && <p className="text-[12px] text-warn">Couldn’t load the COT report: {err}</p>}

      {market && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-[13px] font-semibold text-ink">
            {market.name} <span className="font-normal text-ink-muted">· week of {mdy(market.date)}</span>
            {inWidget && <span className="ml-1 inline-block align-middle"><InfoTip content={TIP} maxWidth="24rem" /></span>}
          </p>
          <div className="flex gap-1" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => setYears(r.years)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${years === r.years ? 'bg-brand/20 text-brand' : 'text-ink-muted hover:text-ink'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {market && (
        <div className="grid grid-cols-3 gap-2">
          {GROUPS.map(({ g, label, who, color }) => (
            <ReadTile key={g} label={label} who={who} color={color} r={market[g]} />
          ))}
        </div>
      )}

      {detail === null && !err ? (
        <div className="h-64 animate-pulse rounded-lg bg-page/50" />
      ) : series.length > 2 ? (
        <div className="flex flex-col gap-1">
          {detail?.has_price && (
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{displayCode(detail.proxy)} Price (ETF proxy)</p>
              <div className="h-24">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={series} syncId="cot" margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                    <XAxis dataKey="date" hide />
                    <YAxis tickFormatter={(v: number) => `$${v.toFixed(0)}`} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={false} tickLine={false} width={48} domain={['auto', 'auto']} />
                    <Tooltip
                      contentStyle={{ background: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 }}
                      labelFormatter={(v) => mdy(String(v))}
                      formatter={(v) => [v == null ? '—' : `$${Number(v).toFixed(2)}`, displayCode(detail.proxy)]}
                    />
                    <Line type="monotone" dataKey="price" stroke={PRICE} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <NetPane data={series} k="comm" color={BIG} name="Commercials (Big Money)" band={bands.comm} />
          <NetPane data={series} k="small" color={RETAIL} name="Small Traders (Retail)" band={bands.small} />
          <div className="h-7">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series} syncId="cot" margin={{ top: 0, right: 4, bottom: 0, left: 48 }}>
                <YAxis hide domain={[0, 1]} />
                <XAxis dataKey="date" tickFormatter={tick} minTickGap={40} tick={{ fill: INK_MUTED, fontSize: 10 }} axisLine={{ stroke: HAIRLINE }} tickLine={false} />
                <Line dataKey="comm" stroke="transparent" dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-[11px] text-ink-muted">
            Dashed lines: the 3-year extremes (top and bottom 10% of the range). Source: CFTC Commitments of Traders (legacy, futures only), updated each Friday.
          </p>
        </div>
      ) : (
        detail && <p className="text-[12px] text-ink-muted">No reports saved for this market yet.</p>
      )}
    </div>
  )

  if (inWidget) return body
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-hairline bg-surface p-4">
      <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-ink-2">
        Futures Positioning
        <InfoTip content={TIP} maxWidth="24rem" />
      </h3>
      {body}
    </div>
  )
}

