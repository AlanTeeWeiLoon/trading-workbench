import type { Account } from '../../types'
import { PageIcon } from '../ui/PageIcon'
import { InfoTip } from '../ui/Tooltip'
import { ValuationPage } from './ValuationPage'
import { QmiPage } from './QmiPage'

/* Valuation: one page, two tools for "is it worth buying at this price?"
 *   Fair Value   the S&P 500 (and single lookups) vs ValueSource's fair value
 *   QMI Scanner  the course author's 7 steps on your watchlists and positions
 * Each tab is its own route (#/valuation, #/qmi), so Back, deep links and the
 * Daily Review tasks keep working; the sidebar shows the one Valuation entry. */

export type ValuationTab = 'fair' | 'qmi'

const TABS: { id: ValuationTab; label: string; href: string; icon: string; tip: string }[] = [
  {
    id: 'fair',
    label: 'Fair Value',
    href: '#/valuation',
    icon: 'M3.5 16a8.5 8.5 0 0117 0M12 16l4.2-4.4M12 16h.01M4 20h16',
    tip: 'Fair Value\nWhere the S&P 500 trades vs its estimated fair value: cheap, fair or dear, by sector',
  },
  {
    id: 'qmi',
    label: 'QMI Scanner',
    href: '#/qmi',
    icon: 'M9 5h11M9 12h11M9 19h11M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2',
    tip: "QMI Scanner\nthe course author's 7-step check (great business, great price, great entry) on your watchlists and positions",
  },
]

const HELP =
  'Valuation\nIs it worth buying at this price?\nFair Value: the S&P 500 vs ValueSource\'s fair value, newly cheap names, sectors\nQMI Scanner: the 7-step business + price + entry check on your own stocks'

export function ValuationHubPage({ account, tab, focusId }: { account: Account; tab: ValuationTab; focusId?: string }) {
  return (
    <div className="page-enter space-y-4">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <PageIcon name="valuation" size="sm" />
        Valuation
        <InfoTip content={HELP} />
      </h2>
      <div role="tablist" aria-label="Valuation tools" className="flex gap-1 overflow-x-auto rounded-2xl border border-hairline bg-surface p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map((t) => (
          <a
            key={t.id}
            href={t.href}
            role="tab"
            aria-selected={tab === t.id}
            title={t.tip}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition ${
              tab === t.id ? 'bg-brand/15 text-brand ring-1 ring-brand/40' : 'text-ink-muted hover:bg-page hover:text-ink-2'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
              <path d={t.icon} />
            </svg>
            {t.label}
          </a>
        ))}
      </div>
      {tab === 'qmi' ? <QmiPage account={account} embedded /> : <ValuationPage account={account} focusId={focusId} embedded />}
    </div>
  )
}
