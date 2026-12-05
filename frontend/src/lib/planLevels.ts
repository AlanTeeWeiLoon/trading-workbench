// Price levels a source named, pulled out of a level card's free text so each
// one can become a moomoo alert or a line on the chart in one tap.
//
// The card's fields say what a number is (support / resistance / entry /
// stop); in the free-text note a nearby keyword does (加仓 → add, 止损 → stop,
// 目标 → target, 支撑 / 阻力 …). A number that is really something else is
// skipped: a percentage (10-20%), a moving-average period (20日均线, EMA30), a
// multiple (30倍), a share count, a date, the price at the time (现价 1335).
// A keyword only applies within its own clause (not across ；。). With today's price known, anything
// far from it (under 40% or over 250%) is dropped as a misread.

// Short source names for chart labels / alert notes ("Nova 支撑 331").
const SHORT: Record<string, string> = {
  'Nova Markets': 'Nova', 'Ridge Markets': 'Ridge', 'Atlas Markets': 'Atlas', 'Sunrise Finance': 'Sunrise', 'Harbor Stocks': 'Harbor',
  'Lumen Money': 'Lumen', 'Talk Invest': 'Talk', 'Cafe Stocks': 'Cafe', 'Meridian': 'Meridian', TrendFeed: 'TrendFeed',
}
export const shortSource = (s: string | null | undefined) => (s ? SHORT[s] ?? s : 'Source')

export type LevelKind = 'support' | 'resistance' | 'entry' | 'add' | 'target' | 'stop'
export type PlanLevel = { kind: LevelKind; price: number; text: string }

export const LEVEL_META: Record<LevelKind, { label: string; zh: string; color: string; style: 'solid' | 'dashed' | 'dotted' }> = {
  support: { label: 'Support', zh: '支撑', color: '#4a94ea', style: 'solid' },
  resistance: { label: 'Resistance', zh: '阻力', color: '#ef4444', style: 'solid' },
  entry: { label: 'Entry', zh: '入场', color: '#22c55e', style: 'solid' },
  add: { label: 'Add', zh: '加仓', color: '#fab219', style: 'dashed' },
  target: { label: 'Target', zh: '目标', color: '#a78bfa', style: 'dashed' },
  stop: { label: 'Stop', zh: '止损', color: '#f97316', style: 'dotted' },
}

const NUM = /(?:US\$|\$)?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/g
// what follows a number that makes it NOT a price
const NOT_PRICE_AFTER = /^\s*(?:[-–~至到]\s*\d+(?:\.\d+)?\s*)?(?:%|％|倍|x\b|×|日|天|周|週|月|年|季|股|手|亿|億|万|萬|千|k\b|bps|个|個|次|期|号|號|分钟|小时|bar|day|week|month|year|-?day|ma\b|ema\b)/i
// what precedes a number that makes it NOT a price
// (an indicator's period may sit in brackets: "跌破EMA(230)" is the 230-bar
// EMA, not a price)
const NOT_PRICE_BEFORE = /(?:ema|sma|ma|rsi|macd|kdj|q|fy|第|前|近|过去|過去|均价约?|均價約?|成本约?|成本約?|cost)\s*[(（]?\s*$/i
// the price at the time of the call ("现价 1335.06") is context, not a level
const CURRENT_PRICE_BEFORE = /(?:现价|現價|当前价?|當前價?|目前价?|目前價?|股价|股價|收盘价?|收盤價?|收于|收於|price|now|currently|last)\s*(?:约|約|在|为|為|at|is|:|：|=)?\s*(?:US\$|\$)?\s*$/i
// a keyword doesn't reach across a clause break ("目标约590；现价1335")
const CLAUSE_BREAK = /[；;。!！?？\n]/g

const KEYWORDS: [RegExp, LevelKind][] = [
  [/止损|止損|停损|停損|跌破|stop/i, 'stop'],
  [/加仓|加倉|加码|加碼|补仓|補倉|买入|買入|建仓|建倉|抄底|入场|入場|接回|buy|add/i, 'add'],
  [/止盈|目标|目標|target|卖出|賣出|减仓|減倉|卖|賣|trim/i, 'target'],
  [/支撑|支撐|support/i, 'support'],
  [/阻力|压力|壓力|突破|resistance/i, 'resistance'],
]

function numbers(text: string): { price: number; at: number; end: number }[] {
  const out: { price: number; at: number; end: number }[] = []
  for (const m of text.matchAll(NUM)) {
    const at = m.index ?? 0
    const end = at + m[0].length
    if (NOT_PRICE_AFTER.test(text.slice(end))) continue
    if (NOT_PRICE_BEFORE.test(text.slice(Math.max(0, at - 6), at))) continue
    if (CURRENT_PRICE_BEFORE.test(text.slice(Math.max(0, at - 12), at))) continue
    // the end of a range that ends in % ("10–20%") — its start was skipped above
    if (/^\s*%/.test(text.slice(end))) continue
    const price = Number((m[1] + (m[2] ?? '')).replace(/,/g, ''))
    if (!(price > 0.5 && price < 100_000)) continue
    if (price >= 1990 && price <= 2040 && Number.isInteger(price) && /年|\//.test(text.slice(end, end + 2))) continue
    out.push({ price, at, end })
  }
  return out
}

/** The nearest keyword before position `at` (within 10 characters), if any. */
function kindNear(text: string, at: number): LevelKind | null {
  let before = text.slice(Math.max(0, at - 10), at)
  const cut = [...before.matchAll(CLAUSE_BREAK)].pop()
  if (cut) before = before.slice((cut.index ?? 0) + 1)
  let best: { kind: LevelKind; pos: number } | null = null
  for (const [re, kind] of KEYWORDS) {
    const g = new RegExp(re.source, 'gi')
    for (const m of before.matchAll(g)) {
      const pos = m.index ?? 0
      if (!best || pos > best.pos) best = { kind, pos }
    }
  }
  return best?.kind ?? null
}

/** A keyword right AFTER the number ("317加仓", "900以下加仓") - Chinese often
 *  puts the action after the price, and it wins over one before it. */
function kindAfter(text: string, end: number): LevelKind | null {
  const after = text.slice(end, end + 8).replace(/^\s*(?:元|美元|美金|以下|以上|附近|左右|一带|一帶|上方|下方|區|区|位置)*/, '')
  for (const [re, kind] of KEYWORDS) {
    if (new RegExp(`^(?:${re.source})`, 'i').test(after)) return kind
  }
  return null
}

type PlanLike = { support?: string | null; resistance?: string | null; entry?: string | null; stop?: string | null; note?: string | null }

/** Every level in a card, deduped (two within 0.5% are the same level). */
export function extractLevels(plan: PlanLike, last?: number | null): PlanLevel[] {
  const found: PlanLevel[] = []
  const fields: [keyof PlanLike, LevelKind | null][] = [
    ['entry', 'entry'], ['support', 'support'], ['resistance', 'resistance'], ['stop', 'stop'], ['note', null],
  ]
  for (const [field, base] of fields) {
    const text = plan[field]
    if (!text) continue
    for (const n of numbers(text)) {
      // a field's own keyword can refine it ("170 卖 Call" in resistance is a target)
      const near = kindAfter(text, n.end) ?? kindNear(text, n.at)
      const kind: LevelKind | null =
        base == null ? near
          : base === 'resistance' && near === 'target' ? 'target'
          : (base === 'entry' || base === 'support') && near === 'add' ? 'add'
          : base
      if (!kind) continue // a bare number in the note: no idea what it is
      if (last && (n.price < last * 0.4 || n.price > last * 2.5)) continue
      if (found.some((f) => Math.abs(f.price / n.price - 1) < 0.005)) continue
      found.push({ kind, price: n.price, text })
    }
  }
  return found.sort((a, b) => b.price - a.price)
}
