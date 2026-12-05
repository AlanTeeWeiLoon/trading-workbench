// Learn search: filters the lesson library by a term (ROE, moat, 加码…) across
// every written part of a lesson, in the browser. The library is already
// loaded whole for the grid (~60 lessons, ~0.7 MB) and the Learn cleanup keeps
// it to 6 months, so a scan per keystroke costs a few milliseconds; past a few
// thousand lessons this would move to a SQLite FTS5 endpoint instead.
//
//   - Every word of the query must match (AND); each word also matches its
//     synonyms (ROE ↔ return on equity ↔ 股东权益报酬率), since lessons mix
//     English and Chinese.
//   - A short Latin term (≤ 4 letters: ROE, EPS, P/E) must stand alone, so ROE
//     doesn't hit "probe"; longer terms and Chinese match anywhere.
//   - Hits are weighted by where they land (title, glossary term and tags above
//     a passing mention), and each result keeps a snippet of its best hit.
import type { Lesson } from '../types'

// Each group is one concept; a query word in any form matches all of them.
const SYNONYMS: string[][] = [
  ['roe', 'return on equity', '股东权益报酬率', '股東權益報酬率', '净资产收益率', '淨資產收益率'],
  ['roic', 'return on invested capital', '投入资本回报率', '投入資本回報率'],
  ['roa', 'return on assets', '资产回报率', '資產報酬率'],
  ['p/e', 'pe', 'pe ratio', 'price to earnings', 'price-to-earnings', '市盈率', '本益比'],
  ['peg', 'peg ratio'],
  ['p/b', 'pb', 'price to book', '市净率', '股價淨值比'],
  ['eps', 'earnings per share', '每股收益', '每股盈余', '每股盈餘'],
  ['fcf', 'free cash flow', '自由现金流', '自由現金流'],
  ['dcf', 'discounted cash flow', '现金流折现', '現金流折現'],
  ['moat', 'economic moat', '护城河', '護城河'],
  ['rsi', 'relative strength index', '相对强弱', '相對強弱'],
  ['macd'],
  ['ema', 'exponential moving average', '指数移动平均', '指數移動平均'],
  ['sma', 'simple moving average', '简单移动平均', '簡單移動平均'],
  ['moving average', '均线', '均線', '移动平均', '移動平均'],
  ['dividend', '股息', '分红', '股利'],
  ['fair value', 'intrinsic value', '合理价', '合理價', '内在价值', '內在價值'],
  ['support', '支撑', '支撐'],
  ['resistance', '阻力', '压力', '壓力'],
  ['stop loss', 'stop-loss', '止损', '停損'],
  ['dca', 'dollar cost averaging', '定投', '定期定额', '定期定額'],
  ['etf', '指数基金', '指數基金'],
  ['valuation', '估值'],
  ['margin', '利润率', '利潤率', '毛利率'],
]

const norm = (s: string) => s.toLowerCase().normalize('NFKC')
const VARIANTS = new Map<string, string[]>()
for (const g of SYNONYMS) for (const w of g) VARIANTS.set(norm(w), g.map(norm))

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SHORT_LATIN = /^[a-z0-9/&.-]{1,4}$/

/** One query word → a regex matching it or any of its synonyms. A short Latin
 *  form must not sit inside a longer word (no lookbehind: iOS 16.3 lacks it). */
function wordRegex(word: string): RegExp {
  const forms = VARIANTS.get(word) ?? [word]
  const parts = forms.map((f) => (SHORT_LATIN.test(f) ? `(?:^|[^a-z0-9])(${escape(f)})(?![a-z0-9])` : `(${escape(f)})`))
  return new RegExp(parts.join('|'), 'i')
}

/** Splits a query into words, keeping a known multi-word synonym ("free cash
 *  flow", "return on equity") together. */
export function queryWords(q: string): string[] {
  let rest = norm(q).trim()
  if (!rest) return []
  const out: string[] = []
  const phrases = [...VARIANTS.keys()].filter((k) => k.includes(' ')).sort((a, b) => b.length - a.length)
  for (const p of phrases) {
    if (rest.includes(p)) {
      out.push(p)
      rest = rest.split(p).join(' ')
    }
  }
  return [...out, ...rest.split(/\s+/).filter(Boolean)]
}

type Field = { label: string; weight: number; text: string }

/** Every searchable piece of a lesson, labelled for the snippet. */
function fields(l: Lesson): Field[] {
  const c = l.content
  const f: Field[] = [
    { label: 'Title', weight: 10, text: l.title },
    { label: 'Tags', weight: 6, text: (c.tags ?? []).join(' · ') },
    { label: 'Summary', weight: 4, text: c.tldr ?? '' },
    { label: 'Section', weight: 3, text: [c.category, c.course].filter(Boolean).join(' · ') },
  ]
  // term and definition together, so a glossary hit's snippet explains it
  for (const g of c.glossary ?? []) f.push({ label: 'Glossary', weight: 7, text: `${g.term} — ${g.definition}` })
  for (const p of c.key_points ?? []) {
    f.push({ label: 'Key point', weight: 5, text: p.title })
    f.push({ label: p.title, weight: 3, text: p.detail })
  }
  for (const fw of c.frameworks ?? []) {
    f.push({ label: 'Framework', weight: 4, text: fw.title })
    for (const s of fw.steps ?? []) f.push({ label: fw.title, weight: 3, text: [s.label, s.detail].filter(Boolean).join(': ') })
  }
  for (const p of c.principles ?? []) f.push({ label: 'Rule', weight: 3, text: [p.rule, p.why].filter(Boolean).join(' — ') })
  for (const x of c.formulas ?? []) f.push({ label: `Formula · ${x.name}`, weight: 4, text: [x.name, x.formula, x.rule, x.note, x.example].filter(Boolean).join(' · ') })
  for (const t of c.tables ?? []) f.push({ label: t.title, weight: 2, text: [t.title, t.columns.join(' · '), ...t.rows.map((r) => r.join(' · ')), t.note ?? ''].join(' · ') })
  for (const s of c.stock_ideas ?? []) f.push({ label: `Stock · ${s.code.split('.').pop()}`, weight: 2, text: [s.code.split('.').pop(), s.name, s.thesis].filter(Boolean).join(' · ') })
  for (const t of c.takeaways ?? []) f.push({ label: 'Do this next', weight: 2, text: t })
  for (const q of c.quotes ?? []) f.push({ label: 'Quote', weight: 1, text: q })
  for (const q of c.quiz ?? []) f.push({ label: 'Quiz', weight: 1, text: [q.question, ...q.options, q.explain ?? ''].join(' · ') })
  for (const ch of c.charts ?? []) f.push({ label: 'Chart', weight: 1, text: [ch.title, ch.note ?? ''].join(' · ') })
  return f.filter((x) => x.text)
}

export type LessonHit = {
  lesson: Lesson
  score: number
  /** the best hit: where it is, and the text around it split for highlighting */
  where: string
  before: string
  match: string
  after: string
}

const SNIP = 70

/** The lessons matching every word of `q`, best first (empty query → []). */
export function searchLessons(lessons: Lesson[], q: string): LessonHit[] {
  const words = queryWords(q)
  if (!words.length) return []
  const res = words.map(wordRegex)
  const hits: LessonHit[] = []
  for (const l of lessons) {
    const fs = fields(l)
    let score = 0
    let best: { f: Field; m: RegExpExecArray } | null = null
    let all = true
    for (const re of res) {
      let found = false
      for (const f of fs) {
        const m = re.exec(f.text)
        if (!m) continue
        found = true
        score += f.weight
        if (!best || f.weight > best.f.weight) best = { f, m }
      }
      if (!found) {
        all = false
        break
      }
    }
    if (!all || !best) continue
    // the captured group is the term itself (a short-term match also caught
    // the character before it)
    const m = best.m
    const term = m.slice(1).find((g) => g != null) ?? m[0]
    const at = m.index + m[0].indexOf(term)
    const t = best.f.text
    const start = Math.max(0, at - SNIP)
    const end = Math.min(t.length, at + term.length + SNIP)
    hits.push({
      lesson: l,
      score,
      where: best.f.label,
      before: (start > 0 ? '…' : '') + t.slice(start, at),
      match: t.slice(at, at + term.length),
      after: t.slice(at + term.length, end) + (end < t.length ? '…' : ''),
    })
  }
  return hits.sort((a, b) => b.score - a.score)
}

/** Every form a query can take on the page (for highlighting inside a lesson). */
export function highlightRegex(q: string): RegExp | null {
  const words = queryWords(q)
  if (!words.length) return null
  return new RegExp(words.map((w) => wordRegex(w).source).join('|'), 'i')
}
