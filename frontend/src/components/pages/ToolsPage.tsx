import type { Account } from '../../types'
import { PageIcon } from '../ui/PageIcon'
import { GrowthProjector } from '../tools/GrowthProjector'
import { PositionSize } from '../tools/PositionSize'
import { AverageDown } from '../tools/AverageDown'
import { EquitySim } from '../tools/EquitySim'
import { DrawdownRecovery } from '../tools/DrawdownRecovery'
import { FireNumber } from '../tools/FireNumber'
import { Rebalance } from '../tools/Rebalance'
import { Correlation } from '../tools/Correlation'

/* Tools: money calculators that sit beside the trading pages. One tab per
 * tool ('#/tools/{tool}'); Growth Projector is the first. The tools still to
 * build are in docs/ROADMAP.md → Tools. */

export type ToolKey = 'growth' | 'size' | 'average' | 'equity' | 'drawdown' | 'fire' | 'rebalance' | 'correlation'

const TOOLS: { key: ToolKey; label: string; blurb: string; icon: string; color: string }[] = [
  {
    key: 'growth',
    label: 'Growth Projector',
    blurb: 'What your money and a monthly DCA could become, compared across the S&P, one stock, a source, the bank and cash.',
    icon: 'M3 17l5-5 4 4 8-8M15 8h5v5',
    color: '#2ec5d3',
  },
  {
    key: 'size',
    label: 'Position Size',
    blurb: 'How many shares to buy so a stop-out loses only the risk % you chose, with the R ladder to the target.',
    icon: 'M12 2v4M12 18v4M2 12h4M18 12h4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    color: '#f59e0b',
  },
  {
    key: 'average',
    label: 'Break-Even / Average Down',
    blurb: 'What an add-on buy does to your average cost, the break-even after fees and the move you need.',
    icon: 'M4 7h16M4 17h16M8 12h8M12 3v4M12 17v4',
    color: '#a855f7',
  },
  {
    key: 'equity',
    label: 'Strategy Equity Simulator',
    blurb: 'Trade a measured setup 2,000 times at your risk %: typical and bad-luck equity, drawdown and the chance of ruin.',
    icon: 'M3 3v18h18M7 15l3-3 3 2 5-6',
    color: '#22c55e',
  },
  {
    key: 'drawdown',
    label: 'Drawdown Recovery',
    blurb: 'A −X% loss needs +Y% back: how long that takes, how long the S&P really took, and what your losers need.',
    icon: 'M3 7l6 6 4-4 8 8M21 11v6h-6',
    color: '#ef4444',
  },
  {
    key: 'fire',
    label: 'FIRE Number',
    blurb: 'The nest egg that pays your spending (25× at 4%), years to get there, and Coast, Lean and Fat FIRE.',
    icon: 'M12 3c1 3 4 4.5 4 8a4 4 0 1 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-7z',
    color: '#f59e0b',
  },
  {
    key: 'rebalance',
    label: 'Rebalancing Helper',
    blurb: 'Your weights now vs the ones you want, and the whole-share buys and sells (or cash-only buys) to get back.',
    icon: 'M12 3v18M5 7h14M7 7l-3 7h6zM17 7l-3 7h6z',
    color: '#14b8a6',
  },
  {
    key: 'correlation',
    label: 'Diversification',
    blurb: "How your holdings move together: a correlation map, each one's volatility, and the portfolio's.",
    icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    color: '#6366f1',
  },
]

export function ToolsPage({ account, tool }: { account: Account; tool?: ToolKey }) {
  const active = TOOLS.find((t) => t.key === tool) ?? TOOLS[0]
  return (
    <div className="page-enter space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="tools" />
          Tools
        </h2>
        <p className="text-[12.5px] text-ink-muted">Calculators for planning, measured on this app&apos;s saved prices.</p>
      </div>
      <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Tools">
        {TOOLS.map((t) => {
          const on = t.key === active.key
          return (
            <a
              key={t.key}
              href={`#/tools/${t.key}`}
              aria-current={on ? 'page' : undefined}
              className={`ui-lift flex min-w-[15rem] max-w-sm shrink-0 items-start gap-2.5 rounded-xl border px-3 py-2.5 transition ${
                on ? 'bg-surface' : 'border-hairline bg-surface/50 hover:border-edge'
              }`}
              style={on ? { borderColor: `${t.color}77`, boxShadow: `0 0 0 1px ${t.color}22, 0 10px 30px -18px ${t.color}` } : undefined}
            >
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: `${t.color}22`, color: t.color }}>
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={t.icon} />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-ink">{t.label}</span>
                <span className="block text-[11.5px] leading-snug text-ink-muted">{t.blurb}</span>
              </span>
            </a>
          )
        })}
      </nav>
      {active.key === 'growth' && <GrowthProjector account={account} />}
      {active.key === 'size' && <PositionSize account={account} />}
      {active.key === 'average' && <AverageDown account={account} />}
      {active.key === 'equity' && <EquitySim account={account} />}
      {active.key === 'drawdown' && <DrawdownRecovery account={account} />}
      {active.key === 'fire' && <FireNumber />}
      {active.key === 'rebalance' && <Rebalance account={account} />}
      {active.key === 'correlation' && <Correlation account={account} />}
    </div>
  )
}
