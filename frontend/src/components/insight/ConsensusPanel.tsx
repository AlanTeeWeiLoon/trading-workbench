import { useEffect, useMemo, useRef, useState } from 'react'
import type { TicketRequest } from '../../lib/orderTicket'
import { getConsensus, getPositions, lookupValuations } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useCardOpen } from '../../hooks/useCardOpen'
import { useLocalState } from '../../hooks/usePersistentState'
import { useDismiss } from '../../hooks/useDismiss'
import { isFreshDate } from '../../lib/freshness'
import type { Account, ConsensusItem, Valuation } from '../../types'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { CornerBadge } from '../ui/FreshBadge'
import { Hint } from '../ui/Hint'
import { InfoTip } from '../ui/Tooltip'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { ValuationChip } from '../valuation/ValuationChip'
import { ExpandIcon } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const symOf = (t: string) => (t.split('.').pop() ?? t).toUpperCase()

// Split non-single-stock instruments (ETFs, index products, commodity / metal /
// bond / crypto funds) into an "Other" tab so the Stocks tab is pure equities.
// Detected by a curated symbol set plus unambiguous name markers ("ETF" / 指数 /
// "index"). Name markers only — NOT loose commodity words — so an equity like
// "Marathon Oil" or "Barrick Gold" (a real materials STOCK) stays under Stocks.
const OTHER_SYMBOLS = new Set([
  // broad market / index
  'SPY', 'VOO', 'VTI', 'QQQ', 'QQQM', 'IWM', 'DIA', 'SPX', 'NDX', 'DJI', 'RUT', 'VIX',
  // leveraged / inverse
  'TQQQ', 'SQQQ', 'SOXL', 'SOXS', 'SPXL', 'SPXS', 'TNA', 'TZA', 'UPRO', 'LABU', 'TSLL',
  // sector / thematic
  'SMH', 'IGV', 'XLK', 'XLE', 'XLF', 'XLU', 'XLV', 'XLI', 'XLP', 'XLY', 'XLB', 'XLC',
  'XLRE', 'ARKK', 'ARKW', 'ARKG', 'XBI', 'KWEB', 'FXI', 'IBB',
  // commodity / metal / bond / crypto funds
  'GLD', 'IAU', 'SLV', 'GDX', 'GDXJ', 'USO', 'UNG', 'TLT', 'HYG', 'LQD', 'IBIT',
  'FBTC', 'GBTC', 'ETHE', 'ETHA',
])
const OTHER_NAME = /\bETF\b|\bETN\b|指数|\bindex\b/i
const isOther = (symbol: string, name: string | null) =>
  OTHER_SYMBOLS.has(symbol.toUpperCase()) || (!!name && OTHER_NAME.test(name))

// Full channel/source names ("Nova Markets", "Discord · Sifu") are too wide for a
// chip — collapse to the name a user already recognizes from the tab bar.
const SHORT_SOURCE: Record<string, string> = {
  'Nova Markets': 'Nova',
  'Ridge Markets': 'Ridge',
  'Atlas Markets': 'Atlas',
  'Sunrise Finance': 'Sunrise',
  'Harbor Stocks': 'Harbor',
  'Lumen Money': 'Lumen',
  'Talk Invest': 'Talk',
  'Cafe Stocks': 'Cafe',
  'Discord · Sifu': 'Discord',
  TrendFeed: 'TSpider',
}
const shortSource = (s: string) => SHORT_SOURCE[s] ?? s

const STANCE: Record<string, { label: string; short: string; dot: string }> = {
  bullish: { label: '看多 Bullish', short: '多', dot: 'bg-up' },
  bearish: { label: '看空 Bearish', short: '空', dot: 'bg-down' },
  neutral: { label: '中性 Neutral', short: '中性', dot: 'bg-ink-muted' },
  watch: { label: '观望 Watch', short: '观望', dot: 'bg-warn' },
  mentioned: { label: '提及 Mentioned', short: '提及', dot: 'bg-ink-muted' },
}
const stance = (s: string | null) => STANCE[s ?? 'mentioned'] ?? STANCE.mentioned

/** The ONE thing a user should see first: does this ticker's coverage actually
 *  agree, and HOW STRONGLY? One source calling it bullish is a weak read; two
 *  or three independent sources agreeing is progressively stronger. So the
 *  verdict is *tiered* by how many sources point the same way — a lone
 *  directional source reads as a muted "偏多 Leans bullish", not a full
 *  "Bullish" — and a per-source strength meter shows the composition at a
 *  glance. "分歧 Mixed" when sources disagree. */
type VerdictKey = 'bullish' | 'bearish' | 'mixed' | 'watch' | 'mentioned'
type Tier = 'weak' | 'medium' | 'strong'
// One string in each language. A panel-level toggle picks which to show, so the
// cards carry ONE language instead of "中文 English" on every line (saves space).
type Lang = 'zh' | 'en'
type L = { zh: string; en: string }
const t = (l: L, lang: Lang) => l[lang]

const TIER_WORD: Record<Tier, L> = {
  weak: { zh: '弱', en: 'weak' },
  medium: { zh: '中', en: 'med' },
  strong: { zh: '强', en: 'strong' },
}
// agree = how many sources point the same directional way. 1 = tentative.
const tierOf = (agree: number): Tier => (agree >= 3 ? 'strong' : agree === 2 ? 'medium' : 'weak')

/** The ⚡ "strong consensus" subset: three or more sources pointing the SAME
 *  way (raised from 2 on 2026-10-16 — two agreeing was too common to filter on). Written once because the tally, the filter, the tile and the card badge
 *  drifted apart before — the chip claimed ≥2 while the card only marked ≥3, so
 *  the filter kept tickers that carried no ⚡. It is a COUNT, deliberately
 *  separate from the three-step wording above (it now lines up with "强烈 /
 *  Strong bull" at 3+). The user can move the bar (2, 3, 4 …) on the chip;
 *  the filter, the counts and the card ⚡ all read the same `min`. */
const STRONG_MIN = 3
const STRONG_FLOOR = 2
const isStrongConsensus = (v: { key: VerdictKey; agree: number }, min = STRONG_MIN) =>
  (v.key === 'bullish' || v.key === 'bearish') && v.agree >= min

const V_BULL: Record<Tier, L> = {
  weak: { zh: '偏多', en: 'Leans bull' },
  medium: { zh: '看多', en: 'Bullish' },
  strong: { zh: '强烈看多', en: 'Strong bull' },
}
const V_BEAR: Record<Tier, L> = {
  weak: { zh: '偏空', en: 'Leans bear' },
  medium: { zh: '看空', en: 'Bearish' },
  strong: { zh: '强烈看空', en: 'Strong bear' },
}

// Segment colour for the strength meter — one segment per source, by its stance.
const SEG: Record<string, string> = {
  bullish: 'bg-up',
  bearish: 'bg-down',
  watch: 'bg-warn',
  neutral: 'bg-ink-muted/50',
  mentioned: 'bg-edge',
}

/** Quick Trade from the board: the sources' majority stance sets the side
 *  (no levels are on the board; the ticket enters at the last price). */
function consensusTicket(item: ConsensusItem): TicketRequest {
  const bull = item.sources.filter((x) => x.stance === 'bullish').length
  const bear = item.sources.filter((x) => x.stance === 'bearish').length
  const short = bear > bull
  const n = item.source_count
  return {
    code: item.code,
    side: short ? 'SELL' : 'BUY',
    source: 'insight',
    context: `${n} source${n === 1 ? '' : 's'} on the board (${bull} bullish${bear ? `, ${bear} bearish` : ''}), entry at the last price`,
  }
}

function verdictOf(it: ConsensusItem): {
  key: VerdictKey
  label: L
  cls: string
  dot: string
  sub: L
  agree: number // sources on the dominant directional side
  tier: Tier
} {
  const dirs = it.sources.map((s) => s.stance)
  const bull = dirs.filter((s) => s === 'bullish').length
  const bear = dirs.filter((s) => s === 'bearish').length
  const watch = dirs.filter((s) => s === 'watch').length
  const n = it.source_count
  if (bull > 0 && bear === 0) {
    const tier = tierOf(bull)
    const cls = {
      weak: 'border-up/40 bg-up/[0.04] text-up',
      medium: 'border-up/50 bg-up/12 text-up',
      strong: 'border-up/70 bg-up/25 text-up',
    }[tier]
    return {
      key: 'bullish',
      label: V_BULL[tier],
      cls,
      dot: 'bg-up',
      sub: { zh: `${bull}/${n} 源看多 · ${TIER_WORD[tier].zh}`, en: `${bull}/${n} bull · ${TIER_WORD[tier].en}` },
      agree: bull,
      tier,
    }
  }
  if (bear > 0 && bull === 0) {
    const tier = tierOf(bear)
    const cls = {
      weak: 'border-down/40 bg-down/[0.04] text-down',
      medium: 'border-down/50 bg-down/12 text-down',
      strong: 'border-down/70 bg-down/25 text-down',
    }[tier]
    return {
      key: 'bearish',
      label: V_BEAR[tier],
      cls,
      dot: 'bg-down',
      sub: { zh: `${bear}/${n} 源看空 · ${TIER_WORD[tier].zh}`, en: `${bear}/${n} bear · ${TIER_WORD[tier].en}` },
      agree: bear,
      tier,
    }
  }
  if (bull > 0 && bear > 0)
    return {
      key: 'mixed',
      label: { zh: '分歧', en: 'Mixed' },
      cls: 'border-warn/50 bg-warn/10 text-warn',
      dot: 'bg-warn',
      sub: { zh: `${bull} 多 · ${bear} 空`, en: `${bull} bull · ${bear} bear` },
      agree: Math.max(bull, bear),
      tier: 'weak',
    }
  if (watch > 0)
    return {
      key: 'watch',
      label: { zh: '观望', en: 'Watch' },
      cls: 'border-warn/40 bg-warn/[0.06] text-warn',
      dot: 'bg-warn',
      sub: { zh: `${n} 源提及`, en: `${n} sources` },
      agree: 0,
      tier: 'weak',
    }
  return {
    key: 'mentioned',
    label: { zh: '提及', en: 'Mentioned' },
    cls: 'border-hairline bg-page text-ink-2',
    dot: 'bg-ink-muted',
    sub: { zh: `${n} 源提及`, en: `${n} sources` },
    agree: 0,
    tier: 'weak',
  }
}

/** One entry in the colour legend — a dot plus what its colour means. */
function LegendDot({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className={`h-1.5 w-1.5 rounded-full ${cls}`} />
      {label}
    </span>
  )
}

/** Per-source conviction meter: one segment per source, coloured by its stance,
 *  so a lone green among greys reads as weak and three greens as strong. */
function StrengthMeter({ item }: { item: ConsensusItem }) {
  return (
    <div className="flex gap-1" aria-hidden>
      {item.sources.map((s, i) => (
        <span key={i} className={`h-1.5 flex-1 rounded-full ${SEG[s.stance ?? 'mentioned'] ?? 'bg-edge'}`} />
      ))}
    </div>
  )
}

// Order + short labels for the verdict filter chips.
const VERDICT_ORDER: VerdictKey[] = ['bullish', 'bearish', 'mixed', 'watch', 'mentioned']
const VERDICT_CHIP: Record<VerdictKey, { label: L; active: string }> = {
  bullish: { label: { zh: '看多', en: 'Bull' }, active: 'border-up/60 bg-up/15 text-up' },
  bearish: { label: { zh: '看空', en: 'Bear' }, active: 'border-down/60 bg-down/15 text-down' },
  mixed: { label: { zh: '分歧', en: 'Mixed' }, active: 'border-warn/60 bg-warn/15 text-warn' },
  watch: { label: { zh: '观望', en: 'Watch' }, active: 'border-warn/60 bg-warn/15 text-warn' },
  mentioned: { label: { zh: '提及', en: 'Ment.' }, active: 'border-edge bg-page text-ink' },
}

// Panel chrome strings that also switch on the toggle.
const UI: Record<string, L> = {
  title: { zh: '🎯 跨源共识', en: '🎯 Cross-source Consensus' },
  all: { zh: '全部', en: 'All' },
  strong: { zh: '⚡ 强共识', en: '⚡ Strong' },
  strongPick: { zh: '至少几个来源同向', en: 'Sources Agreeing, At Least' },
  held: { zh: '★ 持仓', en: '★ Held' },
  tickers: { zh: '标的', en: 'tickers' },
  bull: { zh: '多', en: 'bull' },
  bear: { zh: '空', en: 'bear' },
  strongTally: { zh: '强共识', en: 'strong' },
  strongBadge: { zh: '强共识', en: 'Strong' },
  empty: { zh: '没有符合筛选的标的', en: 'Nothing matches this filter.' },
  legendBull: { zh: '看多', en: 'Bull' },
  legendBear: { zh: '看空', en: 'Bear' },
  legendWatch: { zh: '观望', en: 'Watch' },
  legendNeutral: { zh: '中性/提及', en: 'Neutral' },
  catStock: { zh: '📈 股票', en: '📈 Stocks' },
  catOther: { zh: '🧺 其他', en: '🧺 Other' },
  catHint: { zh: '其他 = ETF · 指数 · 商品', en: 'Other = ETFs · index · commodities' },
  accuracy: { zh: '🎯 来源准确度', en: '🎯 Source Accuracy' },
  accuracyTip: {
    zh: '这些来源讲对了吗？打开完整的战绩：每一档他们看多／看空的股票，之后价格有没有真的往那个方向走。',
    en: 'Are these sources actually right? Opens the full record — every stock they called bullish or bearish, and whether the price went that way.',
  },
}

/** The PHONE view of one consensus item: ticker + the verdict, and nothing
 *  else. Which sources said it (and when) is detail you go looking for — on a
 *  small screen it turned the panel into an endless scroll. Packed 3-up, the
 *  whole board is one glance; tap through for the full story. */
function ConsensusTile({
  item,
  account,
  held,
  lang,
  onLongPress,
  strongMin = STRONG_MIN,
}: {
  item: ConsensusItem
  account: Account
  held: Set<string>
  lang: Lang
  strongMin?: number
  /** Press-and-hold reveals who called it — see SourcesSheet. */
  onLongPress: (item: ConsensusItem) => void
}) {
  const verdict = verdictOf(item)
  const own = held.has(item.symbol)
  const strong = isStrongConsensus(verdict, strongMin)
  // Long-press = the sources sheet; a normal tap still opens the stock. `fired`
  // swallows the click that follows the hold so we don't navigate away from the
  // sheet we just opened.
  const timer = useRef<number | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (timer.current != null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }
  useEffect(() => cancel, [])
  return (
    <a
      href={stockHref(item.code, account)}
      onTouchStart={() => {
        fired.current = false
        cancel()
        timer.current = window.setTimeout(() => {
          fired.current = true
          onLongPress(item)
        }, 450)
      }}
      onTouchEnd={cancel}
      onTouchMove={cancel}
      onTouchCancel={cancel}
      // Suppress the iOS press-and-hold link callout, which would otherwise
      // pop over our own sheet.
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (fired.current) {
          e.preventDefault()
          fired.current = false
        }
      }}
      className={`flex select-none flex-col items-center gap-0.5 rounded-lg border px-1 py-2 text-center [-webkit-touch-callout:none] ${verdict.cls}`}
    >
      <span className="flex max-w-full items-center gap-0.5">
        {own && (
          <span className="shrink-0 text-[9px] text-brand" title="Held">
            ★
          </span>
        )}
        <span className="truncate text-[12.5px] font-bold text-ink">{item.symbol}</span>
      </span>
      <span className={`text-[10.5px] leading-none ${strong ? 'font-black' : 'font-bold'}`}>
        {strong && <span aria-hidden>⚡</span>}
        {t(VERDICT_CHIP[verdict.key].label, lang)}
      </span>
      <span className="text-[9.5px] leading-none tabular-nums opacity-70">
        {verdict.agree > 0 ? `${verdict.agree}/${item.source_count}` : item.source_count}
      </span>
    </a>
  )
}

/** What a long-press on a tile reveals: who called it, which way, and when —
 *  the per-source line the phone board deliberately leaves out. */
function SourcesSheet({
  item,
  account,
  lang,
  onClose,
  val,
}: {
  item: ConsensusItem
  account: Account
  lang: Lang
  onClose: () => void
  val?: Valuation
}) {
  const verdict = verdictOf(item)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 sm:hidden" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        className="absolute inset-x-0 bottom-0 max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-hairline bg-surface p-4"
        style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-edge" />
        <div className="mb-2 flex items-center gap-2">
          <TickerLogo symbol={item.symbol} size={22} />
          <span className="shrink-0 text-sm font-bold text-ink">{item.symbol}</span>
          {item.name && <span className="min-w-0 truncate text-xs text-ink-muted">{item.name}</span>}
          {val && (
            <span className="ml-auto shrink-0">
              <ValuationChip v={val} size="sm" />
            </span>
          )}
        </div>
        <div
          className={`mb-3 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] font-bold ${verdict.cls}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${verdict.dot}`} />
          {t(verdict.label, lang)}
          <span className="font-semibold opacity-70">· {t(verdict.sub, lang)}</span>
        </div>
        <ul className="space-y-1.5">
          {item.sources.map((s, i) => (
            <li key={i} className="flex items-center gap-2 text-[12.5px]">
              <span className={`h-2 w-2 shrink-0 rounded-full ${stance(s.stance).dot}`} />
              <span className="font-medium text-ink">{shortSource(s.source)}</span>
              <span className="truncate text-ink-muted">{stance(s.stance).label}</span>
              {s.date && (
                <span className="ml-auto shrink-0 tabular-nums text-[11px] text-ink-muted">
                  {s.date}
                </span>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex gap-2">
          <GoLink href={stockHref(item.code, account)} onClick={onClose} size="lg" className="flex-1 justify-center">
            Open {item.symbol}
          </GoLink>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-hairline px-4 py-2 text-[13px] font-semibold text-ink-2"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

function ConsensusCard({
  item,
  account,
  held,
  lang,
  onChart,
  val,
  strongMin = STRONG_MIN,
}: {
  item: ConsensusItem
  account: Account
  held: Set<string>
  lang: Lang
  onChart: (code: string, trade?: TicketRequest | null) => void
  /** ValueSource fair-value read, when the ticker is covered (S&P 500). */
  val?: Valuation
  /** the ⚡ bar the panel's Strong chip is set to */
  strongMin?: number
}) {
  const own = held.has(item.symbol)
  const verdict = verdictOf(item)
  // NEW when a source flagged this ticker TODAY — the freshest cross-source
  // updates lead the card header.
  const fresh = isFreshDate(item.latest_date, 0)
  return (
    <div className="ui-lift relative flex flex-col gap-1.5 rounded-lg border border-hairline bg-surface p-2.5 hover:border-edge">
      {fresh && <CornerBadge kind="new" title={`Updated today (${item.latest_date})`} />}
      <div className="flex items-center gap-1.5">
        <TickerLogo symbol={item.symbol} size={18} />
        <TickerLink
          code={item.code}
          account={account}
          className="shrink-0 text-[13px] font-bold"
        >
          {item.symbol}
        </TickerLink>
        {item.name && <span className="min-w-0 truncate text-[10.5px] text-ink-muted">{item.name}</span>}
        {own && (
          <span
            title="Held in this account"
            className="shrink-0 rounded-full border border-warn/50 bg-warn/10 px-1 py-px text-[9px] font-bold uppercase text-warn"
          >
            ★
          </span>
        )}
        {/* the call beside its valuation: is the stock cheap or rich? */}
        {val && (
          <span className="ml-auto shrink-0">
            <ValuationChip v={val} size="xs" />
          </span>
        )}
        <button
          type="button"
          onClick={() => onChart(item.code, consensusTicket(item))}
          title="Chart"
          className={`${val ? '' : 'ml-auto '}shrink-0 cursor-pointer rounded border border-edge px-1 py-0.5 text-[11px] leading-none text-ink-2 hover:text-ink`}
        >
          📈
        </button>
      </div>

      {/* The one headline claim — its colour/fill weight scales with how many
          sources agree, so a lone directional source looks tentative and two
          or more pointing the same way reads as a consensus. */}
      <div className={`flex flex-col gap-1 rounded-md border px-2 py-1.5 ${verdict.cls}`}>
        <div className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${verdict.dot}`} />
          <span className={`text-[11.5px] ${isStrongConsensus(verdict, strongMin) ? 'font-black' : 'font-bold'}`}>
            {t(verdict.label, lang)}
          </span>
          {isStrongConsensus(verdict, strongMin) && (
            <span className="rounded bg-current/20 px-1 py-px text-[8px] font-black uppercase tracking-wide">
              {t(UI.strongBadge, lang)}
            </span>
          )}
          <span className="ml-auto text-[10px] font-semibold tabular-nums opacity-70">{t(verdict.sub, lang)}</span>
        </div>
        {/* conviction meter — one segment per source, coloured by its stance */}
        <StrengthMeter item={item} />
      </div>

      {/* Per-source detail — the coloured dot already carries the stance (see the
          legend), so no repeated 多/空/中性 word; just source + a small date. */}
      <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10.5px] leading-snug text-ink-2">
        {item.sources.map((s, i) => (
          <span
            key={i}
            title={stance(s.stance).label}
            className="inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${stance(s.stance).dot}`} />
            <span className="font-medium">{shortSource(s.source)}</span>
            {s.date && <span className="text-[9.5px] tabular-nums text-ink-muted">{s.date.slice(5)}</span>}
          </span>
        ))}
      </div>
    </div>
  )
}

/** The hero panel of the Insight page: tickers flagged by more than one source
 *  (the Discord Sifu + the followed channels) within a tight recent window —
 *  recent cross-source agreement reads as a more reliable signal. */
export function ConsensusPanel({ account }: { account: Account }) {
  const [items, setItems] = useState<ConsensusItem[] | null>(null)
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [chart, setChart] = useState<StockChartTarget | null>(null)
  // Phone only: the tile whose per-source detail is being long-pressed open.
  const [sheet, setSheet] = useState<ConsensusItem | null>(null)
  const [verdict, setVerdict] = useState<VerdictKey | 'all'>('all')
  const [heldOnly, setHeldOnly] = useState(false)
  // "Strong" = ≥3 sources agree on a direction (STRONG_MIN) — the subset the whole
  // panel is really about, so it's ON by default (click to show every mention).
  const [strongOnly, setStrongOnly] = useState(true)
  // ...and how many sources make "strong" — the user's bar, remembered.
  const [strongMin, setStrongMin] = useLocalState<number>('consensus.strongMin', STRONG_MIN)
  const [pickOpen, setPickOpen] = useState(false)
  const [pickPos, setPickPos] = useState({ left: 0, top: 0 })
  const pickRef = useRef<HTMLSpanElement>(null)
  useDismiss(pickRef, () => setPickOpen(false), { active: pickOpen })
  // Stocks vs "Other" (ETFs / index / commodity funds) — so the Stocks tab is
  // pure equities. Durable preference, defaults to Stocks.
  const [category, setCategory] = useLocalState<'stock' | 'other'>('consensus.category', 'stock')
  // The panel is tall (a grid of every multi-source ticker); let the user fold
  // it to just the header + a one-line tally, remembered across visits.
  const [open, setOpen] = useCardOpen('consensus.panel.open', true)
  // Show ONE language at a time (verdict labels were "中文 English" on every
  // card). Defaults to English; durable preference — survives closing the browser.
  const [lang, setLang] = useLocalState<Lang>('consensus.lang', 'en')

  useEffect(() => {
    getConsensus().then(setItems).catch(() => setItems([]))
  }, [])
  // Each ticker's fair-value read (only S&P 500 names come back), so a call
  // sits beside its valuation. One batch lookup for the whole board.
  const [vals, setVals] = useState<Record<string, Valuation>>({})
  const codeKey = (items ?? []).map((it) => it.code).join(',')
  useEffect(() => {
    if (!codeKey) return
    lookupValuations(codeKey.split(','))
      .then(setVals)
      .catch(() => {})
  }, [codeKey])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(new Set(ps.filter((p) => p.qty).map((p) => symOf(p.code)))))
      .catch(() => {})
  }, [account])

  // How many stocks vs other instruments — drives the two category tabs' counts.
  const catCounts = useMemo(() => {
    let stock = 0
    let other = 0
    for (const it of items ?? []) (isOther(it.symbol, it.name) ? other++ : stock++)
    return { stock, other }
  }, [items])
  // Items in the ACTIVE category — every count and the grid below work off this,
  // so the verdict-chip numbers always match what's shown.
  const inCategory = useMemo(
    () => (items ?? []).filter((it) => (category === 'other') === isOther(it.symbol, it.name)),
    [items, category],
  )

  // Per-verdict counts (and a held count) drive which filter chips appear and
  // what number each shows — a filter for a verdict nobody has is just noise.
  const { counts, heldCount, strongCount, byMin } = useMemo(() => {
    const c: Record<VerdictKey, number> = { bullish: 0, bearish: 0, mixed: 0, watch: 0, mentioned: 0 }
    let h = 0
    let strong = 0
    // how many tickers clear each possible bar, for the picker (2 … most agreeing)
    const agrees: number[] = []
    for (const it of inCategory) {
      const v = verdictOf(it)
      c[v.key]++
      if (held.has(it.symbol)) h++
      if (isStrongConsensus(v, strongMin)) strong++
      if (v.key === 'bullish' || v.key === 'bearish') agrees.push(v.agree)
    }
    const top = Math.max(STRONG_MIN + 1, ...agrees)
    const by: { min: number; n: number }[] = []
    for (let m = STRONG_FLOOR; m <= top; m++) by.push({ min: m, n: agrees.filter((a) => a >= m).length })
    return { counts: c, heldCount: h, strongCount: strong, byMin: by }
  }, [inCategory, held, strongMin])

  // Strong (≥3 agree) is a STOCKS-tab filter. "Other" (ETFs / index / commodity
  // funds) rarely has two independent sources agreeing, so the default-on strong
  // filter is ignored on that tab — otherwise switching to Other would strand an
  // empty grid. The stock-tab preference is preserved (not cleared) either way.
  const strongActive = category === 'stock' && strongOnly

  const shown = useMemo(
    () =>
      inCategory.filter((it) => {
        const v = verdictOf(it)
        return (
          (verdict === 'all' || v.key === verdict) &&
          (!heldOnly || held.has(it.symbol)) &&
          (!strongActive || isStrongConsensus(v, strongMin))
        )
      }),
    [inCategory, verdict, heldOnly, strongActive, strongMin, held],
  )

  if (!items || items.length === 0) return null

  const chip = (active: boolean, activeCls: string) =>
    `shrink-0 cursor-pointer whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
      active ? activeCls : 'border-hairline text-ink-muted hover:text-ink-2'
    }`

  return (
    <div className="rounded-2xl border border-[#a78bfa]/30 bg-gradient-to-br from-[#a78bfa]/[0.07] to-transparent p-3 sm:p-4">
      <div className={`flex items-center gap-2 ${open ? 'mb-3' : ''}`}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          {/* truncate, not shrink-0: with everything in this row refusing to
              shrink the title collided with the toggle + Accuracy link on a
              phone. It now gives way instead of overlapping. */}
          <h3 className="truncate text-sm font-bold text-ink">{t(UI.title, lang)}</h3>
          {/* collapsed: a compact tally so the fold still carries the signal */}
          {!open && (
            <span className="ml-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full border border-hairline px-1.5 py-px tabular-nums text-ink-muted">
                {t(category === 'stock' ? UI.catStock : UI.catOther, lang)} {inCategory.length}
              </span>
              {counts.bullish > 0 && (
                <span className="rounded-full border border-up/40 bg-up/10 px-1.5 py-px tabular-nums text-up">
                  {counts.bullish} {t(UI.bull, lang)}
                </span>
              )}
              {counts.bearish > 0 && (
                <span className="rounded-full border border-down/40 bg-down/10 px-1.5 py-px tabular-nums text-down">
                  {counts.bearish} {t(UI.bear, lang)}
                </span>
              )}
              {strongCount > 0 && (
                <span className="rounded-full border border-[#a78bfa]/50 bg-[#a78bfa]/15 px-1.5 py-px tabular-nums text-ink">
                  ⚡ {strongCount} {t(UI.strongTally, lang)}
                </span>
              )}
            </span>
          )}
          <ExpandIcon open={open} className="ml-auto" />
        </button>
        {/* Language toggle — show ONE language across the panel to save space. */}
        <div className="flex shrink-0 overflow-hidden rounded-md border border-hairline text-[10px] font-bold">
          {(['zh', 'en'] as Lang[]).map((lg) => (
            <button
              key={lg}
              type="button"
              onClick={() => setLang(lg)}
              title={lg === 'zh' ? '中文' : 'English'}
              className={`cursor-pointer px-1.5 py-0.5 transition ${
                lang === lg ? 'bg-[#a78bfa]/20 text-ink' : 'text-ink-muted hover:text-ink-2'
              }`}
            >
              {lg === 'zh' ? '中' : 'EN'}
            </button>
          ))}
        </div>
        {/* Colour legend — what each dot / meter segment means, so the cards below
            can drop the repeated stance words. Top-right of the panel. */}
        {open && (
          <div className="hidden shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-hairline bg-page/50 px-2.5 py-1 text-[10px] font-medium text-ink-muted sm:flex">
            <LegendDot cls="bg-up" label={t(UI.legendBull, lang)} />
            <LegendDot cls="bg-down" label={t(UI.legendBear, lang)} />
            <LegendDot cls="bg-warn" label={t(UI.legendWatch, lang)} />
            <LegendDot cls="bg-ink-muted" label={t(UI.legendNeutral, lang)} />
          </div>
)}
        {/* The other half of the question this panel raises: the sources agree —
            but are they any good? One click to the measured record. */}
        <a
          href="#/accuracy"
          title={t(UI.accuracyTip, lang)}
          className="shrink-0 cursor-pointer rounded-md border border-[#a78bfa]/40 bg-[#a78bfa]/10 px-2 py-0.5 text-[11px] font-semibold text-ink-2 transition hover:border-[#a78bfa]/70 hover:text-ink"
        >
          {/* Icon-only on a phone — the full label is what pushed this row
              into an overlap. */}
          <span className="hidden sm:inline">{t(UI.accuracy, lang)} →</span>
          <span className="sm:hidden" aria-hidden>🎯</span>
        </a>
        <InfoTip
          side="bottom"
          maxWidth="24rem"
          content="Tickers flagged by more than one source (the Discord Sifu, Nova, Ridge, Atlas, Meridian, Sunrise, Harbor, Lumen, Talk, Cafe, TrendFeed) within ~5 days of each other. The colored banner on each card is the overall verdict — bullish/bearish only when every directional source agrees, 'Mixed' when they don't. Recent agreement across independent sources is a more reliable read; stale, weeks-apart mentions are excluded. Use the 中/EN toggle to switch the panel's language." />
      </div>

      {!open ? null : (
      <>
      {/* Onboarding explainer — desktop only; on a phone it's a paragraph of
          chrome above the data you came for (the chips say the same thing). */}
      <Hint className="mb-3 hidden sm:block">
        {lang === 'zh' ? (
          <>
            名字被 <span className="font-semibold text-ink-2">一个以上来源</span> 在近几天内同时提到，
            <span className="font-semibold text-ink-2">越多来源同向 = 信号越强</span>：仅 1 源为「偏多/偏空（弱）」，
            2 源「看多/看空」，≥3 源「强烈」。⚡ 标记 ≥3 源同向的强共识。颜色含义见右上角图例。
          </>
        ) : (
          <>
            Names flagged by <span className="font-semibold text-ink-2">more than one source</span> within a few
            days — <span className="font-semibold text-ink-2">the more sources agree, the stronger</span>: 1 source =
            “Leans”, 2 = “Bullish/Bearish”, ≥3 = “Strong”. ⚡ marks the ≥3-agreeing subset.
            Colours are in the legend (top-right).
          </>
        )}
      </Hint>

      {/* Category tabs — Stocks vs Other (ETFs / index / commodities), so the
          Stocks view is pure equities. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['stock', 'other'] as const).map((c) => {
          const active = category === c
          const n = c === 'stock' ? catCounts.stock : catCounts.other
          return (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold transition ${
                active
                  ? 'border-[#a78bfa]/60 bg-[#a78bfa]/15 text-ink shadow-[0_0_0_1px] shadow-[#a78bfa]/20'
                  : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
              }`}
            >
              {t(c === 'stock' ? UI.catStock : UI.catOther, lang)}
              <span className="rounded-full bg-current/15 px-1.5 text-[11px] tabular-nums">{n}</span>
            </button>
          )
        })}
        <Hint as="span" className="hidden text-[10.5px] sm:inline">{t(UI.catHint, lang)}</Hint>
      </div>

      {/* Filter bar — narrow by verdict, and optionally to just held names.
          On a phone these eight chips took three stacked rows, so they become
          ONE swipeable row (nothing removed, just no longer a wall). */}
      <div className="mb-3 -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        <button type="button" onClick={() => setVerdict('all')} className={chip(verdict === 'all', 'border-[#a78bfa]/60 bg-[#a78bfa]/15 text-ink')}>
          {t(UI.all, lang)} <span className="tabular-nums opacity-70">{inCategory.length}</span>
        </button>
        {VERDICT_ORDER.filter((k) => counts[k] > 0).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setVerdict((v) => (v === k ? 'all' : k))}
            className={chip(verdict === k, VERDICT_CHIP[k].active)}
          >
            {t(VERDICT_CHIP[k].label, lang)} <span className="tabular-nums opacity-70">{counts[k]}</span>
          </button>
        ))}
        {((category === 'stock' && (strongCount > 0 || strongOnly)) || heldCount > 0) && (
          <span className="mx-0.5 h-4 w-px bg-hairline" />
        )}
        {/* Strong is a Stocks-tab filter (see strongActive) — hidden on Other so
            its selection can't linger there. On Stocks it always renders while
            active (even at 0) so the default-on filter can be switched off. */}
        {category === 'stock' && (strongCount > 0 || strongOnly) && (
          // one pill, two parts: the left toggles the filter, the right (≥N ▾)
          // picks the bar
          <span ref={pickRef}
            className={`inline-flex shrink-0 items-stretch overflow-hidden whitespace-nowrap rounded-full border text-[11.5px] font-semibold transition ${
              strongOnly ? 'border-[#a78bfa]/60 bg-[#a78bfa]/15 text-ink' : 'border-hairline text-ink-muted'
            }`}>
            <button
              type="button"
              onClick={() => setStrongOnly((v) => !v)}
              title={`Only tickers where ${strongMin} or more sources agree on a direction`}
              className="cursor-pointer py-1 pl-2.5 pr-1.5 hover:text-ink"
            >
              {t(UI.strong, lang)} <span className="tabular-nums opacity-70">{strongCount}</span>
            </button>
            {/* the bar itself: ≥2, ≥3, ≥4 … with how many tickers each keeps */}
            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setPickPos({ left: Math.max(8, Math.min(r.right - 208, window.innerWidth - 216)), top: r.bottom + 4 })
                setPickOpen((o) => !o)
              }}
              aria-haspopup="listbox"
              aria-expanded={pickOpen}
              title="Change how many sources must agree"
              className={`cursor-pointer border-l py-1 pl-1.5 pr-2 tabular-nums hover:text-ink ${strongOnly ? 'border-[#a78bfa]/40' : 'border-hairline'}`}
            >
              ≥{strongMin} <span aria-hidden className="text-[9px] opacity-70">▾</span>
            </button>
            {pickOpen && (
              // fixed, not absolute: the chip row scrolls sideways on a phone
              // and would clip it (useDismiss closes it on any scroll)
              <span role="listbox" aria-label={t(UI.strongPick, lang)} style={{ left: pickPos.left, top: pickPos.top }}
                className="ui-pop fixed z-50 w-52 rounded-lg border border-hairline bg-surface p-1 shadow-xl">
                <span className="block px-2 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{t(UI.strongPick, lang)}</span>
                {byMin.map(({ min, n }) => (
                  <button
                    key={min}
                    type="button"
                    role="option"
                    aria-selected={min === strongMin}
                    onClick={() => {
                      setStrongMin(min)
                      setStrongOnly(true)
                      setPickOpen(false)
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1 text-left text-[12px] tabular-nums hover:bg-page/60 ${min === strongMin ? 'font-semibold text-ink' : 'text-ink-2'}`}
                  >
                    <span>
                      ≥ {min} {lang === 'zh' ? '个来源' : 'sources'}
                      {min === STRONG_MIN && <span className="ml-1 text-[10.5px] text-ink-muted">{lang === 'zh' ? '默认' : 'default'}</span>}
                    </span>
                    <span className="text-ink-muted">{n}</span>
                  </button>
                ))}
              </span>
            )}
          </span>
        )}
        {heldCount > 0 && (
          <button
            type="button"
            onClick={() => setHeldOnly((v) => !v)}
            className={chip(heldOnly, 'border-brand/60 bg-brand/15 text-brand')}
          >
            {t(UI.held, lang)} <span className="tabular-nums opacity-70">{heldCount}</span>
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-hairline bg-page/40 px-4 py-6 text-center text-[12.5px] text-ink-muted">
          {t(UI.empty, lang)}
        </p>
      ) : (
        <>
          {/* Phone: dense 3-up board — ticker + verdict only, the whole set in
              one glance. Tap a tile for the full picture. */}
          <div className="sm:hidden">
            <p className="mb-1.5 text-[10px] text-ink-muted">
              {lang === 'zh' ? '点按打开 · 长按查看来源' : 'Tap to open · press and hold for sources'}
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {shown.map((it) => (
                <ConsensusTile
                  key={it.code}
                  item={it}
                  account={account}
                  held={held}
                  lang={lang}
                  onLongPress={setSheet}
                  strongMin={strongMin}
                />
              ))}
            </div>
          </div>
          {/* Desktop keeps the full card (strength meter + per-source line). */}
          <div className="hidden gap-2 sm:grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {shown.map((it) => (
              <ConsensusCard
                key={it.code}
                item={it}
                account={account}
                held={held}
                lang={lang}
                onChart={(code, trade) => setChart({ code, trade })}
                val={vals[it.code]}
                strongMin={strongMin}
              />
            ))}
          </div>
        </>
      )}
      </>
      )}
      {sheet && (
        <SourcesSheet item={sheet} account={account} lang={lang} val={vals[sheet.code]} onClose={() => setSheet(null)} />
      )}
      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
