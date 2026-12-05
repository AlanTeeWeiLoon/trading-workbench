import { useState, type ReactNode } from 'react'
import { ReadMoreButton } from './Disclosure'

/**
 * Long text made easy on the eye (index.css "Comfortable reading").
 *
 *  - `plain`: the reading colour, line height and width, paragraphs split on
 *    blank lines, and the figures ($290, 1%, 100 basis points) in bold.
 *  - `note` (analyst notes and other long prose): also a section label from a
 *    lead-in like "Why it matters:", the "Bottom line" boxed as the verdict,
 *    each paragraph's first sentence a shade brighter, paragraphs over ~3
 *    sentences split, and valuation words marked (over / undervalued, fair
 *    value, raised / cut). All rule-based — the words stay the source's.
 *
 * `collapsed` shows the first section only, with Read more.
 */

const ABBR = /\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mr|Ms|Mrs|Dr|Inc|Corp|Co|Ltd|vs|St|No|U\.S|e\.g|i\.e)\./g
const sentences = (p: string): string[] =>
  p
    .replace(ABBR, '$1\u0002')
    .replace(/([.!?])\s+(?=["“(]?[A-Z0-9])/g, '$1\u0001')
    .split('\u0001')
    .map((x) => x.replace(/\u0002/g, '.').trim())
    .filter(Boolean)

// figures | valuation words (negative | positive | key) — one pass, in order
const MARKS = new RegExp(
  [
    String.raw`((?:US)?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:trillion|billion|million|bn|[BMKT])\b)?|\b\d[\d,]*(?:\.\d+)?\s?(?:%|percent\b|basis points\b|bps\b)|\bfiscal \d{4}\b)`,
    String.raw`(\b(?:(?:moderately|significantly|slightly|modestly) )?overvalued\b|\bdowngraded?\b|\blowered\b|\bwe (?:cut|lower)\b)`,
    String.raw`(\b(?:(?:moderately|significantly|slightly|modestly) )?undervalued\b|\bupgraded?\b|\bwe (?:raise|raised|lift)\b|\bwe've raised\b)`,
    String.raw`(\bfair value(?: estimate)?\b)`,
  ].join('|'),
  'gi',
)

function marked(text: string, full: boolean): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let k = 0
  for (const m of text.matchAll(MARKS)) {
    const i = m.index ?? 0
    const cls = m[1] ? 'read-num' : !full ? null : m[2] ? 'read-neg' : m[3] ? 'read-pos' : 'read-key'
    if (!cls) continue
    if (i > last) out.push(text.slice(last, i))
    out.push(
      <span key={k++} className={cls}>
        {m[0]}
      </span>,
    )
    last = i + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Section = { label: string | null; verdict: boolean; paras: string[] }

const LABEL = /^([A-Z][A-Za-z'’]*(?: [A-Za-z'’]+){0,3}):\s+(?=\S)/
const VERDICT = /bottom line|verdict|conclusion|takeaway|our view/i
const titleCase = (s: string) => s.replace(/\b([a-z])/g, (c) => c.toUpperCase())

function sectionsOf(text: string, note: boolean): Section[] {
  const paras = text
    .replace(/\r/g, '')
    .split(note ? /\n+/ : /\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  const out: Section[] = []
  for (const raw of paras) {
    let p = raw
    let label: string | null = null
    const m = note ? LABEL.exec(p) : null
    if (m) {
      label = titleCase(m[1])
      p = p.slice(m[0].length)
    }
    let chunks = [p]
    if (note) {
      const ss = sentences(p)
      if (ss.length > 3 && p.length > 380) {
        chunks = []
        for (let i = 0; i < ss.length; i += 3) chunks.push(ss.slice(i, i + 3).join(' '))
      }
    }
    if (label || !out.length || !note) out.push({ label, verdict: !!label && VERDICT.test(label), paras: chunks })
    else out[out.length - 1].paras.push(...chunks)
  }
  return out
}

export function ReadableText({
  text,
  variant = 'plain',
  collapsed = false,
  className = '',
  size = 'text-[14px]',
}: {
  text: string
  variant?: 'plain' | 'note'
  /** Start on the first section only, with Read more. */
  collapsed?: boolean
  className?: string
  /** Body size class — panels keep their own scale. */
  size?: string
}) {
  const note = variant === 'note'
  const [open, setOpen] = useState(!collapsed)
  const [on, setOn] = useState<number | null>(null)
  const secs = sectionsOf(text, note)
  const shown = open ? secs : secs.slice(0, 1)
  const more = secs.length > 1 || text.length > 260
  return (
    // data-expanded: a collapsed text the reader opened, so a layout can make room
    // for it (the stock page's Morningstar panel takes the whole row)
    <div className={`read-measure ${className}`} data-expanded={collapsed && open ? '' : undefined}>
      <div className={`read-focusable grid gap-3 ${on != null ? 'read-picked' : ''}`}>
        {shown.map((s, i) => (
          <div
            key={i}
            onClick={() => setOn(i)}
            className={`read-sec grid gap-1.5 ${s.verdict ? 'read-verdict' : ''} ${on === i ? 'read-on' : ''}`}
          >
            {s.label && <span className="read-label">{s.label}</span>}
            {s.paras.map((p, j) => {
              const ss = note ? sentences(p) : []
              const lead = note && j === 0 && ss.length > 1 ? ss[0] : null
              const rest = lead ? p.slice(p.indexOf(lead) + lead.length) : p
              return (
                <p key={j} className={`read-body ${size} ${!open ? 'line-clamp-3' : ''}`}>
                  {lead && <span className="read-lead">{marked(lead, note)}</span>}
                  {marked(rest, note)}
                </p>
              )
            })}
          </div>
        ))}
      </div>
      {collapsed && more && (
        <ReadMoreButton open={open} onToggle={() => setOpen((v) => !v)} className="mt-1.5" />
      )}
    </div>
  )
}
