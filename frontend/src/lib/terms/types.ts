// The Financial Terms guide (Learn → Financial Terms): every money / stock term
// the app shows, explained for someone with no finance background, in English
// and Chinese. One running story — buying into "Corner Bakery" (街角面包店) —
// keeps the numbers consistent from term to term:
//
//   owners' money (equity) $10,000 · bank loan $10,000 · cash $2,000
//   sales (revenue) $40,000 → ingredients $16,000 → gross profit $24,000 (60%)
//   rent, staff, power $20,000 → operating profit $4,000 (10%)
//   interest $800 + tax $1,200 → net profit $2,000 (5%)
//   oven wear (depreciation) $1,000 → EBITDA $5,000 · free cash flow $2,000
//   1,000 shares → EPS $2 · share price $20 → market cap $20,000 · P/E 10
//
// Content only — components/learn/TermVisuals.tsx draws each `visual`.

/** One piece of text in both languages. */
export type L = { en: string; zh: string }
export const L = (en: string, zh: string): L => ({ en, zh })

export type Tone = 'good' | 'ok' | 'bad' | 'neutral'

export type TermVisual =
  /** A number line split into zones (cheap / fair / pricey), with the bakery marked. */
  | {
      kind: 'zones'
      title: L
      min: number
      max: number
      unit?: string
      zones: { to: number; label: L; tone: Tone }[]
      marker?: { value: number; label: L }
    }
  /** Side-by-side bars (two bakeries, or a funnel when `funnel`). */
  | {
      kind: 'bars'
      title: L
      unit?: string
      funnel?: boolean
      items: { label: L; value: number; text?: string; tone?: Tone }[]
      caption?: L
    }
  /** One bar split into parts (owners' money vs the bank's, dividend vs kept). */
  | { kind: 'split'; title: L; parts: { label: L; value: number; text?: string; tone?: Tone }[]; caption?: L }
  /** Events along a line (dates, sessions). */
  | { kind: 'timeline'; title: L; points: { at: L; label: L; tone?: Tone }[]; caption?: L }
  /** A tiny line chart: one or two series over time. */
  | {
      kind: 'line'
      title: L
      x: string[]
      series: { label: L; values: number[]; tone?: Tone }[]
      unit?: string
      caption?: L
    }

export type TermGroup = 'valuation' | 'profitability' | 'growth' | 'health' | 'shareholder' | 'analysts' | 'chart' | 'orders' | 'risk' | 'trading' | 'returns'

export const TERM_GROUPS: { key: TermGroup; label: L; icon: string; color: string; blurb: L }[] = [
  { key: 'valuation', label: L('Valuation', '估值'), icon: '🏷️', color: '#3b82f6', blurb: L('Is the price cheap or expensive for what you get?', '这个价格，相对你得到的东西，是便宜还是贵？') },
  { key: 'profitability', label: L('Profitability', '盈利能力'), icon: '💰', color: '#10b981', blurb: L('How much of each sale turns into profit, and how well the money works.', '每一笔销售有多少变成利润，钱用得好不好。') },
  { key: 'growth', label: L('Growth', '成长'), icon: '🌱', color: '#84cc16', blurb: L('Is the business getting bigger, and how fast?', '生意有没有在变大？变得多快？') },
  { key: 'health', label: L('Financial Health', '财务健康'), icon: '🩺', color: '#f59e0b', blurb: L('Can it pay its bills and survive a bad year?', '它付得起账单吗？熬得过坏年景吗？') },
  { key: 'shareholder', label: L('Dividends & Shares', '股息与股份'), icon: '🎁', color: '#a855f7', blurb: L('What the company hands back to owners, and how many slices the pie has.', '公司回馈给股东什么，以及这块饼被切成多少份。') },
  { key: 'analysts', label: L('Quality, Earnings & Analysts', '质量、财报与分析师'), icon: '🔍', color: '#ec4899', blurb: L('Moats, earnings reports, and what the professionals expect.', '护城河、财报，以及专业人士的预期。') },
  { key: 'chart', label: L('Chart Reading', '看图'), icon: '📈', color: '#06b6d4', blurb: L('Trends, levels and the lines the strategies read on a chart.', '趋势、价位，以及策略在图上读的那些线。') },
  { key: 'orders', label: L('Orders & Exits', '下单与离场'), icon: '🧾', color: '#f97316', blurb: L('How to get in and out: order types, stops, targets and trailing exits.', '怎么进、怎么出：订单类型、止损、目标和移动止损。') },
  { key: 'risk', label: L('Risk & Sizing', '风险与仓位'), icon: '🎯', color: '#ef4444', blurb: L('How much to risk, how to size it, and how to tell a real edge from luck.', '冒多少风险、买多少，以及怎么分辨真优势和运气。') },
  { key: 'trading', label: L('Market Activity', '市场交易数据'), icon: '📊', color: '#8b5cf6', blurb: L('Volume, short interest, money flow and how the stock trades.', '成交量、空头仓位、资金流向，以及这只股票怎么交易。') },
  { key: 'returns', label: L('Your Returns', '你的回报'), icon: '📈', color: '#14b8a6', blurb: L('How your account’s growth % is worked out — and why apps disagree.', '你的账户增长 % 是怎么算出来的——以及为什么各个应用算得不一样。') },
]

export type Term = {
  key: string
  group: TermGroup
  name: string
  zh: string
  /** the short form you see on screen (P/E, ROE) */
  abbr?: string
  /** other words people search by (English or Chinese) */
  aliases?: string[]
  icon: string
  /** the whole idea in one sentence */
  oneLine: L
  /** the Corner Bakery story */
  story: L
  /** formula in words, and the bakery's numbers worked through */
  formula?: { text: L; example: L }
  /** what it tells you / why it matters */
  meaning: L
  /** how to read the number: range → what it means */
  rules?: { range: string; read: L; tone: Tone }[]
  /** where it misleads */
  catch?: L
  /** where you meet it in this app */
  where?: L[]
  related?: string[]
  visual?: TermVisual
  /** Profile Key Metrics ids this term explains (lib/profileMetrics.ts) */
  metrics?: string[]
}
