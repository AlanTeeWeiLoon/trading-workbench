import { useState } from 'react'
import type { Account } from '../../types'
import { TickerLink } from '../ui/TickerLink'

// Backtick markup means "this is a ticker" — but a summary occasionally slips
// a price range or level into backticks by mistake (e.g. `` `100-120` ``
// instead of **100-120**). Without this guard that gets sent straight to
// TickerLink -> withMarket() -> "US.100-120", which fails the backend's stock
// code validation and breaks both the Quick view profile and its chart with a
// 422. Only render the link when the text actually looks like a ticker: a
// bare symbol (optionally with a class-share suffix like BRK.B) or an
// already-market-prefixed code (US.AAPL, HK.00700).
const TICKER_LIKE = /^[A-Za-z]{1,3}\.[A-Za-z0-9]{1,6}$|^[A-Za-z]{1,6}(\.[A-Za-z]{1,3})?$/

/** Inline markers within a summary line: **name** → bold; `TICKER` → blue chip
 *  linking to the stock page. Shared by the Discord and Video insight views. */
export function renderInline(text: string, account: Account, kb: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((t, i) => {
    const key = `${kb}-${i}`
    if (t.startsWith('**') && t.endsWith('**'))
      return (
        <strong key={key} className="font-semibold text-read-strong">
          {t.slice(2, -2)}
        </strong>
      )
    if (t.startsWith('`') && t.endsWith('`')) {
      const sym = t.slice(1, -1)
      if (!TICKER_LIKE.test(sym))
        return (
          <code key={key} className="mx-px rounded border border-edge px-1 py-px text-[0.92em] text-ink-2">
            {sym}
          </code>
        )
      return (
        <TickerLink
          key={key}
          code={sym}
          account={account}
          className="mx-px rounded border border-edge px-1 py-px text-[0.92em] font-semibold text-[#4a94ea]"
        >
          {sym}
        </TickerLink>
      )
    }
    return <span key={key}>{t}</span>
  })
}

/** Render a summary with structure so it reads at a glance, not as a wall:
 *  - `## heading` → violet section header (language-agnostic — works for 中文 too)
 *  - `Label:` / `Label — ` lead (English) → violet label
 *  - `• ` / `- ` bullets → violet dot + body
 *  - **bold** names and `TICKER` chips inline.
 *  Violet is reserved for structure; amber stays for "important" flags. */
export function renderSummary(text: string, account: Account): React.ReactNode {
  return (
    <div className="read-body space-y-1 text-sm">
      {text.split('\n').map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1.5" />
        // '## heading' → section header (used by 中文 summaries with no A–Z lead)
        const hm = line.match(/^\s*##\s+(.*)$/)
        if (hm)
          return (
            <p
              key={i}
              className="flex items-center gap-2 pt-2 text-[14px] font-bold text-[#a78bfa]"
            >
              <span className="h-3 w-1 rounded-full bg-[#a78bfa]/70" />
              {renderInline(hm[1], account, `h${i}`)}
            </p>
          )
        const isBullet = /^\s*[•-]\s/.test(line)
        const content = isBullet ? line.replace(/^\s*[•-]\s*/, '') : line
        // "Label:" / "Label：" / "Label — " lead → colour the label
        const m = content.match(/^([A-Z][\w /&+.'-]{0,28}?)(：|:|\s—\s)([\s\S]*)$/)
        const body = m ? (
          <>
            <span className="font-semibold text-[#a78bfa]">{m[1]}</span>
            <span>{m[2]}</span>
            {renderInline(m[3], account, `b${i}`)}
          </>
        ) : (
          renderInline(content, account, `l${i}`)
        )
        return isBullet ? (
          <div key={i} className="flex gap-2">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#a78bfa]/70" />
            <p>{body}</p>
          </div>
        ) : (
          <p key={i}>{body}</p>
        )
      })}
    </div>
  )
}

/** A button that copies a ready-made "summarize …" prompt to paste to the
 *  assistant (the app has no AI of its own; the assistant writes summaries). */
export function CopyPrompt({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).catch(() => {})
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
      title="Copy this prompt, then paste it to the assistant"
      // Desktop-only, everywhere it's used. On a phone the app is for READING
      // what's already been summarized — you can't paste a prompt to the
      // assistant from there, so these buttons are pure clutter.
      className="hidden items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-[12px] font-semibold text-ink-2 hover:text-ink sm:inline-flex"
    >
      {done ? '✓ Copied' : label ?? `📋 “${text}”`}
    </button>
  )
}
