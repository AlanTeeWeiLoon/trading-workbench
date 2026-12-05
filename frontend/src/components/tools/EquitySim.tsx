import { useEffect, useMemo, useState } from 'react'
import { getAccountSummary, getBacktestStatsByStrategy, getBacktestStatTimeframes } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { simulate, winRFor } from '../../lib/equitySim'
import { strategyLabel } from '../../lib/trackable'
import type { Account, BacktestStatByStrategy } from '../../types'
import { SearchableSelect } from '../ui/SearchableSelect'
import { InfoTip } from '../ui/Tooltip'
import { GrowthChart } from './GrowthChart'
import { Field } from './GrowthProjector'

/* Tools → Strategy Equity Simulator: trade one measured setup at a fixed risk
 * per trade, 2,000 times over, and see the spread of outcomes: the typical
 * and bad-luck equity, the worst drawdown, the longest losing streak and the
 * chance of ruin. Rates come from backtest_stats (every backtest run records
 * them); "Custom" takes your own. Inputs stay in localStorage. */

interface Inputs {
  tf: string
  pick: string // 'strategy_id|DIRECTION' or 'custom'
  winPct: number
  lossPct: number
  winR: number
  start: number
  riskPct: number
  trades: number
  ruinPct: number
}

const DEFAULTS: Inputs = { tf: 'DAY', pick: '', winPct: 40, lossPct: 55, winR: 2, start: 10000, riskPct: 1, trades: 200, ruinPct: 50 }
const COLOR = '#22c55e'
const TF: Record<string, string> = { '15m': '15-Min', '30m': '30-Min', '60m': '1-Hour', DAY: 'Daily', WEEK: 'Weekly' }
const label = (s: BacktestStatByStrategy) => `${strategyLabel(s.strategy_id) ?? s.strategy_id} · ${s.direction === 'LONG' ? 'Long' : 'Short'}`
const usd = (v: number) => `$${Math.round(v).toLocaleString()}`
const pc = (v: number, dp = 0) => `${(v * 100).toFixed(dp)}%`

export function EquitySim({ account }: { account: Account }) {
  const [stored, setStored] = useLocalState<Inputs>('tools.equity.inputs', DEFAULTS)
  const inp = { ...DEFAULTS, ...stored }
  const set = (p: Partial<Inputs>) => setStored((s) => ({ ...DEFAULTS, ...s, ...p }))

  const [tfs, setTfs] = useState<string[]>(['DAY'])
  const [stats, setStats] = useState<BacktestStatByStrategy[]>([])
  const [assets, setAssets] = useState<number | null>(null)
  useEffect(() => {
    getBacktestStatTimeframes().then((t) => t.length && setTfs(t)).catch(() => undefined)
    getAccountSummary(account).then((s) => setAssets(s.total_assets)).catch(() => setAssets(null))
  }, [account])
  useEffect(() => {
    getBacktestStatsByStrategy(inp.tf).then(setStats).catch(() => setStats([]))
  }, [inp.tf])

  const usable = stats.filter((s) => s.trades >= 30 && s.avg_r != null)
  const chosen = inp.pick === 'custom' ? null : usable.find((s) => `${s.strategy_id}|${s.direction}` === inp.pick) ?? usable[0] ?? null
  const rates = chosen
    ? (() => {
        const pWin = chosen.wins / chosen.trades
        const pLoss = chosen.losses / chosen.trades
        return { pWin, pLoss, winR: winRFor(pWin, pLoss, chosen.avg_r as number) }
      })()
    : { pWin: inp.winPct / 100, pLoss: Math.min(inp.lossPct, 100 - inp.winPct) / 100, winR: inp.winR }

  const res = useMemo(
    () => simulate({ ...rates, riskPct: inp.riskPct, trades: inp.trades, start: inp.start, ruinPct: inp.ruinPct }),
    [rates.pWin, rates.pLoss, rates.winR, inp.riskPct, inp.trades, inp.start, inp.ruinPct], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // the same edge at other risk levels: how much is too much
  const sweep = useMemo(
    () =>
      [0.5, 1, 2, 3, 5, 10].map((r) => ({
        r,
        s: simulate({ ...rates, riskPct: r, trades: inp.trades, start: inp.start, ruinPct: inp.ruinPct }),
      })),
    [rates.pWin, rates.pLoss, rates.winR, inp.trades, inp.start, inp.ruinPct], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const rows = res.bands.map((b) => ({ t: b.t, outer: [b.p10, b.p90] as [number, number], inner: [b.p25, b.p75] as [number, number], typical: b.p50, contributed: inp.start }))
  const edge = res.expectancy
  const priv = account === 'real' && assets != null && Math.round(assets) === inp.start ? { 'data-private': true } : {}

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Setup</span>
            <InfoTip content="A strategy's measured record from every backtest you've run (30+ trades), or Custom for your own numbers. Only the win / loss rates and the average R are stored, so each trade is a win of +W R, a −1R loss or a scratch, with W set so the average matches what was measured." />
          </div>
          <div className="flex gap-2">
            <SearchableSelect
              value={inp.tf}
              onChange={(v) => set({ tf: v, pick: '' })}
              searchable={false}
              options={tfs.map((t) => ({ value: t, label: TF[t] ?? t }))}
              buttonClassName="rounded-lg border border-edge bg-page px-2.5 py-1.5 text-[13px] font-semibold text-ink"
            />
            <div className="min-w-0 flex-1">
              <SearchableSelect
                value={chosen ? `${chosen.strategy_id}|${chosen.direction}` : 'custom'}
                onChange={(v) => set({ pick: v })}
                options={[
                  ...usable.map((s) => ({
                    value: `${s.strategy_id}|${s.direction}`,
                    label: label(s),
                    sublabel: `${pc(s.win_rate ?? 0)} win · ${(s.avg_r as number) >= 0 ? '+' : ''}${(s.avg_r as number).toFixed(2)}R · ${s.trades.toLocaleString()} trades`,
                  })),
                  { value: 'custom', label: 'Custom', sublabel: 'your own win rate and win size' },
                ]}
                buttonClassName="w-full rounded-lg border border-edge bg-page px-2.5 py-1.5 text-left text-[13px] font-semibold text-ink hover:border-ink-muted"
                menuWidth="w-80"
              />
            </div>
          </div>
          {chosen ? (
            <p className="text-[11.5px] leading-snug text-ink-muted">
              Measured on {chosen.trades.toLocaleString()} trades across {chosen.stocks} stocks: wins <b className="text-ink-2">{pc(rates.pWin)}</b>, losses{' '}
              <b className="text-ink-2">{pc(rates.pLoss)}</b>, scratches {pc(1 - rates.pWin - rates.pLoss)}, average <b className="text-ink-2">{(chosen.avg_r as number).toFixed(2)}R</b> → a win
              is worth <b className="text-ink-2">+{rates.winR.toFixed(2)}R</b>.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <Field label="Win %" value={inp.winPct} onChange={(v) => set({ winPct: v })} max={100} />
              <Field label="Loss %" value={inp.lossPct} onChange={(v) => set({ lossPct: v })} max={100} help="Losses of 1R. The rest (100 − win − loss) are scratches at 0R." />
              <Field label="Win Size" value={inp.winR} onChange={(v) => set({ winR: v })} suffix="R" step={0.25} />
            </div>
          )}
        </div>
        <Field
          label="Starting Account"
          value={inp.start}
          onChange={(v) => set({ start: v })}
          prefix="$"
          step={1000}
          extra={
            assets != null && assets > 0 ? (
              <button
                type="button"
                onClick={() => set({ start: Math.round(assets) })}
                className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
              >
                Use My Account
              </button>
            ) : undefined
          }
        />
        <Field
          label="Risk Per Trade"
          value={inp.riskPct}
          onChange={(v) => set({ riskPct: v })}
          suffix="% of equity"
          step={0.25}
          max={50}
          help="Of the account's CURRENT value, so position sizes grow after wins and shrink after losses."
          chips={[
            { v: 0.5, label: '0.5%' },
            { v: 1, label: '1%' },
            { v: 2, label: '2%' },
            { v: 5, label: '5%' },
          ]}
        />
        <Field
          label="Trades"
          value={inp.trades}
          onChange={(v) => set({ trades: Math.round(v) })}
          min={10}
          max={2000}
          step={10}
          chips={[
            { v: 50, label: '50' },
            { v: 100, label: '100' },
            { v: 250, label: '250' },
            { v: 500, label: '500' },
          ]}
        />
        <Field label="Ruin Level" value={inp.ruinPct} onChange={(v) => set({ ruinPct: v })} suffix="% of start" max={99} help="A path counts as ruined if the account ever falls to this share of where it started." />
      </section>

      <section className="ui-rise order-first min-w-0 space-y-4 lg:order-none" style={{ animationDelay: '60ms' }} {...priv}>
        <div className="relative overflow-hidden rounded-2xl border bg-surface p-4 sm:p-5" style={{ borderColor: `${COLOR}55` }}>
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-20 blur-3xl" style={{ background: edge > 0 ? COLOR : '#ef4444' }} />
          <div className="relative space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">After {inp.trades} Trades · Typical</span>
              <span className={`text-[12px] font-semibold ${edge > 0 ? 'text-up' : 'text-down'}`}>
                edge {edge >= 0 ? '+' : ''}
                {edge.toFixed(2)}R a trade
              </span>
            </div>
            <div className="text-[clamp(2rem,6vw,3rem)] font-bold leading-none tabular-nums text-ink">{usd(res.final.p50)}</div>
            <div className="grid grid-cols-2 gap-2 @container sm:grid-cols-4">
              {[
                { k: 'Bad Luck (1 in 10)', v: usd(res.final.p10), c: res.final.p10 < inp.start ? 'text-down' : 'text-ink' },
                { k: 'Good Luck (1 in 10)', v: usd(res.final.p90), c: 'text-up' },
                { k: 'Worst Drawdown', v: `−${res.ddMedian.toFixed(0)}%`, sub: `bad luck −${res.ddBad.toFixed(0)}%`, c: 'text-warn' },
                { k: 'Chance Of Ruin', v: pc(res.ruin, res.ruin > 0 && res.ruin < 0.01 ? 1 : 0), sub: `falls to ${inp.ruinPct}% of the start`, c: res.ruin > 0.05 ? 'text-down' : res.ruin > 0 ? 'text-warn' : 'text-up' },
              ].map((t) => (
                <div key={t.k} className="rounded-xl border border-hairline bg-page/40 px-3 py-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                  <div className={`text-[17px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
                  {t.sub && <div className="text-[11px] text-ink-muted">{t.sub}</div>}
                </div>
              ))}
            </div>
            <p className="text-[12px] text-ink-muted">
              Longest losing streak: about <b className="text-ink-2">{res.streakMedian}</b> in a row (bad luck {res.streakBad}). {pc(res.loseMoney)} of the 2,000 paths end below the start.
            </p>
          </div>
        </div>

        <div className="@container rounded-2xl border border-hairline bg-surface p-3 sm:p-4">
          <h3 className="mb-1 text-sm font-semibold text-ink">2,000 Paths</h3>
          <p className="mb-2 text-[11.5px] text-ink-muted">The line is the typical path; the bands hold the middle half and 8 in 10 of all paths.</p>
          <GrowthChart data={rows} series={[{ key: 'typical', label: 'Typical', color: COLOR }]} cur="$" xKey="t" xLabel={(v) => (Number(v) === 0 ? 'Start' : `Trade ${v}`)} band={COLOR} />
        </div>

        <div className="rounded-2xl border border-hairline bg-surface p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Same Setup, Other Risk Levels</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px] tabular-nums">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                  <th className="py-1 pr-3 font-semibold">Risk</th>
                  <th className="py-1 pr-3 font-semibold">Typical</th>
                  <th className="py-1 pr-3 font-semibold">Bad Luck</th>
                  <th className="py-1 pr-3 font-semibold">Drawdown</th>
                  <th className="py-1 font-semibold">Ruin</th>
                </tr>
              </thead>
              <tbody>
                {sweep.map(({ r, s }) => (
                  <tr
                    key={r}
                    onClick={() => set({ riskPct: r })}
                    className={`cursor-pointer border-t border-hairline transition hover:bg-page/50 ${r === inp.riskPct ? 'bg-up/10' : ''}`}
                  >
                    <td className="py-1.5 pr-3 font-semibold text-ink-2">{r}%</td>
                    <td className="py-1.5 pr-3">{usd(s.final.p50)}</td>
                    <td className={`py-1.5 pr-3 ${s.final.p10 < inp.start ? 'text-down' : ''}`}>{usd(s.final.p10)}</td>
                    <td className="py-1.5 pr-3 text-warn">−{s.ddMedian.toFixed(0)}%</td>
                    <td className={`py-1.5 ${s.ruin > 0.05 ? 'text-down' : s.ruin > 0 ? 'text-warn' : 'text-up'}`}>{pc(s.ruin, s.ruin > 0 && s.ruin < 0.01 ? 1 : 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-ink-muted">Backtest results before fees, slippage and gaps through the stop. Live trading is usually worse.</p>
        </div>
      </section>
    </div>
  )
}
