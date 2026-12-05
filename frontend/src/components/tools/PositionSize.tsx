import { useEffect, useMemo, useState } from 'react'
import { getAccountSummary, getCandles, getQuotes } from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode, withMarket } from '../../lib/format'
import { openTicket } from '../../lib/orderTicket'
import { atr, positionSize } from '../../lib/positionSize'
import type { Account } from '../../types'
import { InfoTip } from '../ui/Tooltip'
import { Field, Toggle } from './GrowthProjector'

/* Tools → Position Size & Risk: risk a fixed slice of the account per trade.
 * Shares = (account × risk %) ÷ (entry − stop), capped so the position never
 * costs more than the max-position share of the account. A ticker fills the
 * entry from its last price and offers an ATR stop; "Open In Quick Trade"
 * hands the plan to the floating paper ticket. Inputs stay in localStorage. */

interface Inputs {
  code: string
  account: number
  riskPct: number
  long: boolean
  entry: number
  stopMode: 'price' | 'atr'
  stop: number
  atrMult: number
  targetR: number
  maxPositionPct: number
}

const DEFAULTS: Inputs = {
  code: '',
  account: 10000,
  riskPct: 1,
  long: true,
  entry: 100,
  stopMode: 'price',
  stop: 95,
  atrMult: 1.5,
  targetR: 2,
  maxPositionPct: 100,
}

const usd = (v: number, dp = 0) =>
  `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp })}`
const px = (v: number) => usd(v, v < 10 ? 3 : 2)
const COLOR = '#f59e0b'

export function PositionSize({ account }: { account: Account }) {
  const [stored, setStored] = useLocalState<Inputs>('tools.size.inputs', DEFAULTS)
  const inp = { ...DEFAULTS, ...stored }
  const set = (patch: Partial<Inputs>) => setStored((p) => ({ ...DEFAULTS, ...p, ...patch }))

  const [assets, setAssets] = useState<number | null>(null)
  useEffect(() => {
    getAccountSummary(account)
      .then((s) => setAssets(s.total_assets))
      .catch(() => setAssets(null))
  }, [account])

  // The ticker: last price + ATR(14) on daily bars (both from saved data).
  const [codeText, setCodeText] = useState(inp.code ? displayCode(inp.code) : '')
  const [look, setLook] = useState<{ last: number | null; atr: number | null; name: string | null; err: string | null } | null>(null)
  useEffect(() => {
    if (!inp.code) {
      setLook(null)
      return
    }
    let live = true
    Promise.all([getQuotes([inp.code]).catch(() => []), getCandles(inp.code, 60).catch(() => [])]).then(([q, bars]) => {
      if (!live) return
      const last = q[0]?.last_price ?? null
      setLook({ last, atr: atr(bars), name: q[0]?.name ?? null, err: last == null ? 'No quote for this ticker.' : null })
    })
    return () => {
      live = false
    }
  }, [inp.code])

  const stop = inp.stopMode === 'atr' && look?.atr ? inp.entry - (inp.long ? 1 : -1) * inp.atrMult * look.atr : inp.stop
  const res = useMemo(
    () => positionSize({ account: inp.account, riskPct: inp.riskPct, long: inp.long, entry: inp.entry, stop, targetR: inp.targetR, maxPositionPct: inp.maxPositionPct }),
    [inp.account, inp.riskPct, inp.long, inp.entry, stop, inp.targetR, inp.maxPositionPct],
  )
  const heavy = res.ok && res.costPct > 25
  // The result reveals the account size only when it came from the account.
  const fromAccount = assets != null && Math.round(assets) === inp.account

  const applyCode = () => {
    const c = codeText.trim().toUpperCase()
    set({ code: c ? withMarket(c) : '' })
  }

  return (
    <div className="grid gap-4 @container lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      {/* Inputs */}
      <section className="ui-rise space-y-4 rounded-2xl border border-hairline bg-surface p-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Ticker (Optional)</span>
            <InfoTip content="Fills the entry from the last price and lets the stop sit a multiple of ATR(14) away, from the saved daily bars." />
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              applyCode()
            }}
          >
            <input
              value={codeText}
              onChange={(e) => setCodeText(e.target.value)}
              onBlur={applyCode}
              placeholder="e.g. NVDA"
              className="w-full min-w-0 rounded-lg border border-edge bg-page px-2.5 py-1.5 text-[15px] font-semibold uppercase text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/20"
              aria-label="Ticker"
            />
            {look?.last != null && (
              <button
                type="button"
                onClick={() => set({ entry: look.last as number })}
                className="shrink-0 cursor-pointer rounded-lg border border-brand/40 bg-brand/10 px-2.5 text-[12px] font-semibold text-brand transition hover:bg-brand/20"
                title="Use the last price as the entry"
              >
                Last {px(look.last)}
              </button>
            )}
          </form>
          {look && (
            <p className="text-[11.5px] text-ink-muted">
              {look.err ?? (
                <>
                  {look.name ?? displayCode(inp.code)}
                  {look.atr != null ? (
                    <>
                      {' '}· ATR(14) <b className="text-ink-2">{usd(look.atr, 2)}</b> ({((look.atr / (look.last || 1)) * 100).toFixed(1)}%)
                    </>
                  ) : (
                    ' · no saved daily bars for ATR'
                  )}
                </>
              )}
            </p>
          )}
        </div>

        <Field
          label="Account Value"
          value={inp.account}
          onChange={(v) => set({ account: v })}
          prefix="$"
          step={100}
          chips={[
            { v: 5000, label: '5K' },
            { v: 10000, label: '10K' },
            { v: 50000, label: '50K' },
            { v: 100000, label: '100K' },
          ]}
          extra={
            assets != null && assets > 0 ? (
              <button
                type="button"
                onClick={() => set({ account: Math.round(assets) })}
                className="cursor-pointer rounded-full border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10.5px] font-semibold text-brand transition hover:bg-brand/20"
                title={`Your ${account} account's total assets`}
              >
                Use My Account ·{' '}
                <span data-private>
                  <span data-money>{usd(assets)}</span>
                </span>
              </button>
            ) : undefined
          }
        />
        <Field
          label="Risk Per Trade"
          value={inp.riskPct}
          onChange={(v) => set({ riskPct: v })}
          suffix="% of account"
          step={0.25}
          max={20}
          help="The share of the account you lose if the stop is hit. Most traders keep it at 0.5–2%: ten losers in a row at 1% still leave about 90% of the account."
          chips={[
            { v: 0.5, label: '0.5%' },
            { v: 1, label: '1%' },
            { v: 2, label: '2%' },
          ]}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Direction</span>
          <div className="inline-flex rounded-lg border border-hairline bg-page/50 p-0.5">
            {([true, false] as const).map((l) => (
              <button
                key={String(l)}
                type="button"
                aria-pressed={inp.long === l}
                onClick={() => set({ long: l, stop: inp.entry > 0 ? +(inp.entry * (l ? 0.95 : 1.05)).toFixed(2) : inp.stop })}
                className={`cursor-pointer rounded-md px-3 py-1 text-[12px] font-semibold transition ${
                  inp.long === l ? (l ? 'bg-up/20 text-up' : 'bg-down/20 text-down') : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {l ? 'Long' : 'Short'}
              </button>
            ))}
          </div>
        </div>
        <Field label="Entry" value={inp.entry} onChange={(v) => set({ entry: v })} prefix="$" step={0.01} />
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Stop</span>
            <span className="ml-auto flex items-center gap-1.5 text-[11px] text-ink-2">
              ATR Stop
              <Toggle on={inp.stopMode === 'atr'} onChange={(on) => set({ stopMode: on ? 'atr' : 'price' })} label="ATR stop" />
            </span>
          </div>
          {inp.stopMode === 'atr' ? (
            look?.atr ? (
              <>
                <Field
                  label="ATR Multiple"
                  value={inp.atrMult}
                  onChange={(v) => set({ atrMult: v })}
                  suffix="× ATR"
                  step={0.25}
                  chips={[
                    { v: 1, label: '1×' },
                    { v: 1.5, label: '1.5×' },
                    { v: 2, label: '2×' },
                    { v: 3, label: '3×' },
                  ]}
                />
                <p className="text-[11.5px] text-ink-muted">
                  Stop at <b className="text-ink-2 tabular-nums">{px(stop)}</b>
                </p>
              </>
            ) : (
              <p className="rounded-lg border border-hairline bg-page/50 px-2.5 py-2 text-[12px] text-ink-muted">
                Enter a ticker with saved daily bars to use an ATR stop.
              </p>
            )
          ) : (
            <Field label="Stop Price" value={inp.stop} onChange={(v) => set({ stop: v })} prefix="$" step={0.01} />
          )}
        </div>
        <Field
          label="Target"
          value={inp.targetR}
          onChange={(v) => set({ targetR: v })}
          suffix="R (× the risk)"
          step={0.5}
          chips={[
            { v: 1, label: '1R' },
            { v: 2, label: '2R' },
            { v: 3, label: '3R' },
          ]}
        />
        <Field
          label="Max Position Size"
          value={inp.maxPositionPct}
          onChange={(v) => set({ maxPositionPct: v })}
          suffix="% of account"
          step={5}
          help="Caps what one position may cost. 100% means no margin. With a very tight stop, the risk % alone could ask for more shares than the account can buy."
          chips={[
            { v: 25, label: '25%' },
            { v: 50, label: '50%' },
            { v: 100, label: '100%' },
          ]}
        />
      </section>

      {/* Result */}
      <section className="ui-rise order-first space-y-4 lg:order-none" style={{ animationDelay: '60ms' }} {...(fromAccount ? { 'data-private': true } : {})}>
        <div
          className="relative overflow-hidden rounded-2xl border bg-surface p-5"
          style={{ borderColor: `${COLOR}55`, boxShadow: `0 0 0 1px ${COLOR}1a, 0 18px 40px -28px ${COLOR}` }}
        >
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full opacity-25 blur-3xl" style={{ background: COLOR }} />
          {res.error ? (
            <p className="relative text-[14px] font-semibold text-warn">{res.error}</p>
          ) : null}
          {res.shares > 0 && (
            <div className="relative space-y-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  {inp.long ? 'Buy' : 'Sell Short'}
                  {inp.code ? ` ${displayCode(inp.code)}` : ''}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="text-4xl font-bold tabular-nums text-ink">{res.shares.toLocaleString()}</span>
                  <span className="text-[15px] font-semibold text-ink-2">shares</span>
                  <span className="text-[13px] text-ink-muted">
                    at <span className="tabular-nums">{px(inp.entry)}</span> ={' '}
                    <b className="tabular-nums text-ink-2">{usd(res.cost)}</b> ({res.costPct.toFixed(1)}% of the account)
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
                {[
                  { k: 'Lose At Stop', v: usd(-res.riskDollars), sub: `${res.riskPctActual.toFixed(2)}% of the account`, c: 'text-down' },
                  { k: 'Stop Distance', v: usd(res.riskPerShare, 2), sub: `${res.stopPct.toFixed(2)}% from the entry`, c: 'text-ink' },
                  { k: `Win At ${inp.targetR}R`, v: usd(res.riskDollars * inp.targetR), sub: `target ${px(res.target)}`, c: 'text-up' },
                  { k: 'Break-Even Win Rate', v: `${(100 / (1 + inp.targetR)).toFixed(0)}%`, sub: `wins needed at ${inp.targetR}R`, c: 'text-ink' },
                ].map((t) => (
                  <div key={t.k} className="rounded-xl border border-hairline bg-page/40 px-3 py-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t.k}</div>
                    <div className={`text-[17px] font-bold tabular-nums ${t.c}`}>{t.v}</div>
                    <div className="text-[11px] text-ink-muted">{t.sub}</div>
                  </div>
                ))}
              </div>
              {(res.capped || heavy) && (
                <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-ink-2">
                  {res.capped
                    ? `The max position (${inp.maxPositionPct}% of the account) set the size, so this trade risks ${res.riskPctActual.toFixed(2)}%, less than the ${inp.riskPct}% asked. A tight stop needs a lot of shares to reach the full risk.`
                    : `This one position is ${res.costPct.toFixed(0)}% of the account. The stop limits the loss, but a gap through it can lose more.`}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!inp.code}
                  onClick={() =>
                    openTicket({
                      code: inp.code,
                      side: inp.long ? 'BUY' : 'SELL',
                      source: 'stock',
                      plan: { long: inp.long, entry: inp.entry, stop: +stop.toFixed(2), target: +res.target.toFixed(2), targetR: inp.targetR },
                      shares: res.shares,
                      limitPrice: inp.entry,
                      lastPrice: look?.last ?? null,
                      floating: true,
                      context: 'Position Size tool',
                    })
                  }
                  className="cursor-pointer rounded-lg bg-brand px-3.5 py-2 text-[13px] font-semibold text-page transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                  title={inp.code ? 'Open the paper order ticket with these shares, stop and target' : 'Enter a ticker first'}
                >
                  Open In Quick Trade
                </button>
              </div>
            </div>
          )}
        </div>

        {res.shares > 0 && (
          <div className="rounded-2xl border border-hairline bg-surface p-4">
            <h3 className="mb-2 text-[13px] font-semibold text-ink">R Ladder</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px] tabular-nums">
                <thead>
                  <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                    <th className="py-1 pr-3 font-semibold">Level</th>
                    <th className="py-1 pr-3 font-semibold">Price</th>
                    <th className="py-1 pr-3 font-semibold">Move</th>
                    <th className="py-1 font-semibold">P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-hairline">
                    <td className="py-1.5 pr-3 font-semibold text-down">Stop (−1R)</td>
                    <td className="py-1.5 pr-3">{px(stop)}</td>
                    <td className="py-1.5 pr-3 text-ink-muted">{(((stop - inp.entry) / inp.entry) * 100).toFixed(2)}%</td>
                    <td className="py-1.5 text-down">{usd(-res.riskDollars)}</td>
                  </tr>
                  <tr className="border-t border-hairline">
                    <td className="py-1.5 pr-3 font-semibold text-ink-2">Entry</td>
                    <td className="py-1.5 pr-3">{px(inp.entry)}</td>
                    <td className="py-1.5 pr-3 text-ink-muted">0%</td>
                    <td className="py-1.5 text-ink-muted">$0</td>
                  </tr>
                  {res.ladder.map((l) => (
                    <tr key={l.r} className={`border-t border-hairline ${l.r === inp.targetR ? 'bg-up/10' : ''}`}>
                      <td className="py-1.5 pr-3 font-semibold text-up">
                        +{l.r}R{l.r === inp.targetR ? ' · Target' : ''}
                      </td>
                      <td className="py-1.5 pr-3">{px(l.price)}</td>
                      <td className="py-1.5 pr-3 text-ink-muted">
                        {l.pctMove >= 0 ? '+' : ''}
                        {l.pctMove.toFixed(2)}%
                      </td>
                      <td className="py-1.5 text-up">+{usd(l.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11.5px] text-ink-muted">Before fees and slippage. A gap past the stop loses more than 1R.</p>
          </div>
        )}
      </section>
    </div>
  )
}
