/* Turns a plain tooltip string into something that scans: a long hint becomes
 * one bullet per sentence, a leading "Term: …" or "Term = …" gets its term
 * highlighted, and **bold** / *italic* work anywhere. A new line in the string
 * forces a bullet, so a hint can set its own points. Short hints stay as they
 * are. Rendered by ui/TipText for both <Tooltip> and system/TitleTooltips. */

export type TipSpan = { text: string; style?: 'bold' | 'italic' }
export type TipPoint = { term: string | null; spans: TipSpan[] }

const BULLET_FROM = 90 // characters: shorter hints read fine as one line

// A full stop that doesn't end the sentence.
const ABBREVIATION = /\b(e\.g|i\.e|vs|approx|avg|incl|inc|corp|mr|mrs|dr|st)\.$/i
const SENTENCE_GAP = /(?<=[.!?][)"'”’]?)\s+(?=[A-Z(“"'‘])/

const TERM_COLON = /^([A-Za-z0-9][^:.()]{0,34}?):\s+(.+)$/s
const TERM_EQUALS = /^([A-Za-z0-9][^=:.()]{0,24}?) = (.+)$/s
const NOT_A_TERM = /^(https?|click|tap)$/i
const TERM_WORDS = 4

const INLINE = /\*\*(.+?)\*\*|(?<![\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])/g

export function splitSentences(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(SENTENCE_GAP)) {
    const last = out[out.length - 1]
    if (last != null && ABBREVIATION.test(last)) out[out.length - 1] = `${last} ${part}`
    else out.push(part)
  }
  return out.map((s) => s.trim()).filter(Boolean)
}

function parseSpans(text: string): TipSpan[] {
  const spans: TipSpan[] = []
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) spans.push({ text: text.slice(at, m.index) })
    spans.push(m[1] != null ? { text: m[1], style: 'bold' } : { text: m[2], style: 'italic' })
    at = m.index + m[0].length
  }
  if (at < text.length) spans.push({ text: text.slice(at) })
  return spans
}

function parsePoint(line: string): TipPoint {
  const m = TERM_COLON.exec(line) ?? TERM_EQUALS.exec(line)
  // a longer lead-in ("Tasks tick off on their own: …") is a sentence, not a term
  if (m && !NOT_A_TERM.test(m[1]) && m[1].split(' ').length <= TERM_WORDS) return { term: m[1], spans: parseSpans(m[2]) }
  return { term: null, spans: parseSpans(line) }
}

/** The bullets for a hint, or null when it should stay one plain line. */
export function tipPoints(text: string): TipPoint[] | null {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length > 1) return lines.map(parsePoint)
  const line = lines[0] ?? ''
  if (line.length < BULLET_FROM) return null
  const sentences = splitSentences(line)
  return sentences.length > 1 ? sentences.map(parsePoint) : null
}

/** Inline **bold** / *italic* for a hint that stays one line. */
export const tipSpans = parseSpans
