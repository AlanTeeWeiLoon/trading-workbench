// The dashboard's headline banner: total equity + a cumulative-P&L sparkline on
// the left, and the four numbers that answer "how am I doing right now" on the
// right — today's P&L, open floating P&L, realized P&L and win rate. Reuses the
// positions/ledger the dashboard already polls; self-fetches the account summary
// and the P&L curve (not fetched elsewhere on this page).
import { useMemo } from 'react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getAccountSummary, getPnlCurve } from '../../api/client'
import { useCachedResource } from '../../hooks/useCachedResource'
import { usePnlFmt } from '../../lib/currency'
import { accountLabel } from '../../lib/format'
import type { Account, LedgerResponse, Position } from '../../types'
import { SkeletonBar } from '../ui/Skeleton'
import { useInWidget } from './widgetContext'

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const SURFACE = '#1a1a19'
const HAIRLINE = '#2c2c2a'

const signed = (fmt: (v: number | null) => string, v: number | null) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 'YYYY-MM-DD' → 'Sep 14, 2026' for the sparkline tooltip label. */
const fmtDate = (s: unknown): string => {
  const str = String(s ?? '')
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str)
  if (!m) return str
  return `${MON[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`
}

function Metric({
  label,
  value,
  tone,
  sub,
}: {
  label: string
  value: string
  tone?: 'up' | 'down' | 'neutral'
  sub?: string
}) {
  const toneCls = tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'
  return (
    <div className="flex flex-col justify-center">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold tabular-nums ${toneCls}`}>{value}</p>
      {sub && <p className="text-[11px] text-ink-muted">{sub}</p>}
    </div>
  )
}

export function PortfolioHero({
  account,
  positions,
  ledger,
}: {
  account: Account
  positions: Position[] | null
  ledger: LedgerResponse | null
}) {
  // Cached session-wide so the equity number and its curve are on screen the
  // instant you land on the dashboard again (they barely change between visits);
  // they still revalidate in the background on the interval. usePolling blanked
  // both to null on every remount, which is why the sparkline flashed empty.
  const summary = useCachedResource(`acct-summary|${account}`, () => getAccountSummary(account), 30_000)
  const curve = useCachedResource(`pnl-curve|${account}`, () => getPnlCurve(account), 120_000)
  const { fmt, cur } = usePnlFmt()

  const dayPnl = useMemo(() => {
    const ps = positions ?? []
    if (!ps.length) return null
    let sum = 0
    let any = false
    for (const p of ps)
      if (p.today_pl_val != null) {
        sum += p.today_pl_val
        any = true
      }
    return any ? sum : null
  }, [positions])

  const openPnl = useMemo(() => {
    const ps = positions ?? []
    if (!ps.length) return null
    let sum = 0
    let any = false
    for (const p of ps)
      if (p.pl_val != null) {
        sum += p.pl_val
        any = true
      }
    return any ? sum : null
  }, [positions])

  const spark = useMemo(
    () => (curve.data ?? []).map((p) => ({ date: p.date, total: p.total })),
    [curve.data],
  )
  const equity = summary.data?.total_assets ?? null
  const openCount = (positions ?? []).filter((p) => p.qty !== 0).length
  const realized = ledger?.summary.realized_pnl ?? null
  const winRate = ledger?.summary.win_rate ?? null
  const closed = ledger?.summary.closed_trades ?? 0

  const curveUp = spark.length > 1 ? spark[spark.length - 1].total >= spark[0].total : true
  const curveColor = curveUp ? UP : DOWN
  const loading = summary.data === null && !summary.error

  const inWidget = useInWidget()
  return (
    <div className={inWidget ? '' : 'ui-lift rounded-2xl border border-hairline bg-surface p-5'}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)] lg:items-center">
        {/* Equity + performance sparkline */}
        <div className="flex flex-col">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            {accountLabel(account)} · Total Equity ({cur})
          </p>
          {loading ? (
            <SkeletonBar className="mt-1.5 h-9 w-40" />
          ) : (
            <p className="mt-0.5 text-4xl font-semibold tabular-nums leading-tight">
              {equity != null ? fmt(equity) : '—'}
            </p>
          )}
          <div className="mt-2 h-14">
            {curve.data === null && !curve.error ? (
              // First-ever load (nothing cached yet) — a placeholder so the row
              // reserves its height instead of collapsing, then filling in.
              <SkeletonBar className="h-full w-full" />
            ) : spark.length > 1 ? (
              <ResponsiveContainer debounce={80}>
                <AreaChart data={spark} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="hero-eq" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={curveColor} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={curveColor} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  {/* Hidden date axis so the tooltip label is the bar's date,
                      not its array index (which showed as a bare "242"). */}
                  <XAxis dataKey="date" hide />
                  <YAxis hide domain={['dataMin', 'dataMax']} />
                  <Tooltip
                    contentStyle={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}`, borderRadius: 8, fontSize: 12 }}
                    itemStyle={{ color: '#fff' }}
                    labelFormatter={fmtDate}
                    formatter={(v) => [signed(fmt, Number(v)), `Cumulative P&L (${cur})`]}
                  />
                  <Area type="monotone" dataKey="total" stroke={curveColor} strokeWidth={2} fill="url(#hero-eq)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            ) : null}
          </div>
        </div>

        {/* The "how am I doing" numbers */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Metric
            label={`Today's P&L (${cur})`}
            value={signed(fmt, dayPnl)}
            tone={dayPnl == null ? 'neutral' : dayPnl > 0 ? 'up' : dayPnl < 0 ? 'down' : 'neutral'}
            sub={dayPnl == null ? 'No open positions' : `${openCount} open`}
          />
          <Metric
            label={`Open P&L (${cur})`}
            value={signed(fmt, openPnl)}
            tone={openPnl == null ? 'neutral' : openPnl > 0 ? 'up' : openPnl < 0 ? 'down' : 'neutral'}
            sub="Unrealized"
          />
          <Metric
            label={`Realized P&L (${cur})`}
            value={signed(fmt, realized)}
            tone={realized == null ? 'neutral' : realized > 0 ? 'up' : realized < 0 ? 'down' : 'neutral'}
            sub={`${closed} closed`}
          />
          <Metric
            label="Win Rate"
            value={winRate != null ? `${(winRate * 100).toFixed(0)}%` : '—'}
            sub={
              ledger
                ? `${ledger.summary.wins}W · ${ledger.summary.losses}L`
                : undefined
            }
          />
        </div>
      </div>
    </div>
  )
}
