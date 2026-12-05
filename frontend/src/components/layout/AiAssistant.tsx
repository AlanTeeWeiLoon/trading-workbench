import { useEffect, useMemo, useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import { useSheetGestures } from '../../hooks/useSheetGestures'
import { useScrollLock } from '../../hooks/useScrollLock'
import {
  getQuotes,
  askQuestion,
  getAsk,
  getAskHistory,
  getAskRecent,
  getAskStatus,
  getConsensus,
  getWatchlists,
} from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { useRecentValues } from '../../hooks/useRecentValues'
import { displayCode, looksLikeTicker, withMarket } from '../../lib/format'
import type { Account, AskResult, AskStatus, ConsensusItem, WatchlistGroup } from '../../types'
import { isEarningsAnswer } from '../../types'
import { answerBadge, AssessmentCard, EarningsChips, fmtWhen, localDay, Progress, SUGGESTIONS, useEarningsQuestions } from '../stock/CoreAssessment'
import { TickerLogo } from '../ui/TickerLogo'
import { FloatPill, FloatSlot } from './FloatStack'
import { GoLink } from '../ui/GoLink'
import { ReadMoreButton } from '../ui/Disclosure'

/* Lens — the app's AI analyst, on every page.
 *
 * Desktop: a tab tucked into the right edge that slides out on hover. Phone: a
 * small floating button above the tab bar (no hover on a phone). It opens a
 * chat: pick a ticker (type-ahead over this page, recent searches, watchlists
 * and the names the video sources are talking about), then one of the fixed
 * questions. The answer is the same Core Assessment as the stock page: the
 * app's rule-based score, explained by Claude through the user's own
 * subscription (backend services/ask_service.py: no tools, public data only,
 * numbers checked, never billed). */

const LENS_BLUE = '#7cc0ff'
const LENS_GOLD = '#ffd57a'
const LENS_GREEN = '#5fe08f'

/** The Lens mark: three arcs (the three lenses) turning slowly around a spark. */
export function LensOrb({ size = 32, busy = false }: { size?: number; busy?: boolean }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <span
        className="absolute inset-0 rounded-full opacity-60 blur-[6px]"
        style={{ background: `conic-gradient(from 0deg, ${LENS_BLUE}55, ${LENS_GOLD}55, ${LENS_GREEN}55, ${LENS_BLUE}55)` }}
      />
      <svg viewBox="0 0 40 40" className={`relative h-full w-full ${busy ? 'lens-spin-fast' : 'lens-spin'}`} aria-hidden>
        <circle cx="20" cy="20" r="18" fill="#101010" />
        {[LENS_BLUE, LENS_GOLD, LENS_GREEN].map((c, i) => (
          <circle
            key={c}
            cx="20"
            cy="20"
            r="14"
            fill="none"
            stroke={c}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="22 66"
            strokeDashoffset={-i * 29.3}
          />
        ))}
      </svg>
      <svg viewBox="0 0 40 40" className="lens-breathe absolute h-full w-full" aria-hidden>
        <path d="M20 13.5 L21.6 18.4 L26.5 20 L21.6 21.6 L20 26.5 L18.4 21.6 L13.5 20 L18.4 18.4 Z" fill="#fff" />
      </svg>
    </span>
  )
}

interface Suggestion {
  code: string
  name?: string | null
  group: string
}

const symOf = (code: string) => (code.split('.').pop() ?? code).toUpperCase()


/** The ticker field: type-ahead over the page's ticker, recents, watchlists and
 *  the names the video sources are talking about. */
function TickerPicker({
  currentCode,
  onPick,
}: {
  currentCode: string | null
  onPick: (code: string) => void
}) {
  const [q, setQ] = useState('')
  const [rawRecents, , , removeRecent] = useRecentValues('ticker-search')
  // drop anything that was never a ticker (a typed sentence saved by mistake)
  const recents = useMemo(() => rawRecents.filter(looksLikeTicker), [rawRecents])
  useEffect(() => {
    rawRecents.filter((r) => !looksLikeTicker(r)).forEach(removeRecent)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawRecents])
  const [checking, setChecking] = useState(false)
  const [bad, setBad] = useState<string | null>(null)
  const [lists, setLists] = useState<WatchlistGroup[]>([])
  const [trending, setTrending] = useState<ConsensusItem[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    getWatchlists().then(setLists).catch(() => {})
    getConsensus()
      .then((c) => setTrending(c.filter((x) => x.source_count >= 2)))
      .catch(() => {})
    // a desktop gets the cursor; a phone does NOT (the keyboard would cover
    // the chat before you've even chosen) — the chips below need no typing
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) inputRef.current?.focus()
  }, [])

  const items = useMemo(() => {
    const seen = new Set<string>()
    const out: Suggestion[] = []
    const add = (code: string, name: string | null | undefined, group: string) => {
      const c = withMarket(code.toUpperCase())
      if (seen.has(c)) return
      seen.add(c)
      out.push({ code: c, name, group })
    }
    if (currentCode) add(currentCode, null, 'On This Page')
    recents.forEach((r) => add(r, null, 'Recent'))
    lists.forEach((g) => g.items.forEach((it) => add(it.code, it.name, 'Watchlist')))
    ;[...trending]
      .sort((a, b) => (b.latest_date ?? '').localeCompare(a.latest_date ?? '') || b.source_count - a.source_count)
      .forEach((t) => add(t.code, t.name, 'Talked About'))
    const needle = q.trim().toUpperCase()
    const hit = needle
      ? out.filter((s) => symOf(s.code).startsWith(needle) || (s.name ?? '').toUpperCase().includes(needle))
      : out
    // exact / prefix symbol matches first
    hit.sort((a, b) => Number(symOf(b.code) === needle) - Number(symOf(a.code) === needle))
    return hit.slice(0, needle ? 10 : 14)
  }, [currentCode, recents, lists, trending, q])

  const typed = q.trim().toUpperCase()
  const typedOk = looksLikeTicker(typed)
  const typedCode = typed && typedOk ? withMarket(typed) : null
  const pick = (code: string) => {
    setQ('')
    setBad(null)
    onPick(code)
  }
  /** A typed symbol is checked against moomoo before it becomes the ticker. */
  const pickTyped = async (code: string) => {
    setChecking(true)
    setBad(null)
    try {
      const res = await getQuotes([code])
      if (res.some((x) => x.code === code)) pick(code)
      else setBad(`No stock found for ${displayCode(code)}. Check the symbol.`)
    } catch {
      setBad("Couldn't check that symbol right now. Try again.")
    } finally {
      setChecking(false)
    }
  }
  const hint = !typed
    ? null
    : !typedOk
      ? /\s/.test(typed) || typed.length > 8
        ? 'That looks like a question, not a ticker. Pick a stock first, then choose a question.'
        : 'Not a valid ticker. Use the symbol, e.g. NVDA, BRK.B or HK.00700.'
      : bad

  return (
    <div className="space-y-2">
      {/* one tappable row: the stock you're on first, then recent, watchlist and
          talked-about names; typing filters it */}
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
        {typedCode && !items.some((s) => s.code === typedCode) && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void pickTyped(typedCode)}
            disabled={checking}
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-brand/50 bg-brand/10 px-3 py-1.5 text-[12.5px] font-semibold text-ink"
          >
            {checking ? 'Checking…' : `↵ Use ${displayCode(typedCode)}`}
          </button>
        )}
        {items.map((s) => {
          const here = s.group === 'On This Page'
          const recent = s.group === 'Recent'
          return (
            <span
              key={s.code}
              className={`flex shrink-0 items-center rounded-full border text-[12.5px] font-semibold transition ${
                here ? 'border-[#7cc0ff]/60 bg-[#2a62b8]/20 text-ink' : 'border-hairline bg-surface text-ink-2 hover:border-edge hover:text-ink'
              }`}
            >
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s.code)}
                title={`${s.group}${s.name ? ` · ${s.name}` : ''}`}
                className={`flex items-center gap-1.5 py-1 pl-1 active:scale-95 ${recent ? 'pr-1' : 'pr-3'}`}
              >
                <TickerLogo symbol={symOf(s.code)} size={20} />
                {displayCode(s.code)}
                {here && <span className="text-[10px] font-medium text-[#9fd0ff]">this page</span>}
              </button>
              {recent && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => removeRecent(s.code)}
                  aria-label={`Remove ${displayCode(s.code)} from recent`}
                  title="Remove from recent"
                  className="mr-1 rounded-full px-1.5 text-[13px] leading-none text-ink-muted hover:text-ink"
                >
                  ×
                </button>
              )}
            </span>
          )
        })}
      </div>
      <div className="flex items-center gap-2 rounded-xl border border-edge bg-page px-3 py-2 focus-within:border-ink-muted">
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-ink-muted" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setBad(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const first = items[0]?.code
              // a listed suggestion is already a known stock; a new symbol is checked first
              if (typedCode && (!first || symOf(first) !== symOf(typedCode))) void pickTyped(typedCode)
              else if (first && (!typed || typedOk)) pick(first)
            }
          }}
          placeholder="Or type a ticker, e.g. NVDA"
          aria-label="Ticker"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-muted focus:outline-none"
        />
      </div>
      {hint && <p className="px-1 text-[11.5px] text-warn">{hint}</p>}
    </div>
  )
}

/** One question + its answer in the thread. */
function Turn({ r, account, onOpen }: { r: AskResult; account: Account; onOpen: () => void }) {
  const [card, setCard] = useState(false)
  const a = r.answer
  const st = answerBadge(a)
  const earnings = isEarningsAnswer(a) ? a : null
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-[#7cc0ff]/25 bg-[#2a62b8]/20 px-3 py-2 text-[13px] text-ink">
          <span className="font-semibold">{displayCode(r.code)}</span>
          <span className="text-ink-2"> · {r.question}</span>
          <p className="mt-0.5 text-right text-[10px] text-ink-muted">{fmtWhen(r.created_at)}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <LensOrb size={24} busy={r.status !== 'done' && r.status !== 'error'} />
        <div className="min-w-0 flex-1">
          {r.status === 'error' ? (
            <p className="rounded-2xl rounded-tl-md border border-hairline bg-surface px-3 py-2 text-[12.5px] text-down">
              Couldn't answer: {r.error}
            </p>
          ) : r.status !== 'done' || !a ? (
            <Progress status={r.status} />
          ) : (
            <div className="rounded-2xl rounded-tl-md border border-hairline bg-surface px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span
                  className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                  style={{ color: st!.color, borderColor: `${st!.color}55`, background: `${st!.color}14` }}
                >
                  {st!.text}
                </span>
                {earnings ? (
                  <span className="text-[11px] text-ink-muted">{earnings.mode === 'upcoming' ? 'Earnings Preview' : 'Earnings Review'}</span>
                ) : (
                  !isEarningsAnswer(a) && a.score?.score != null && <span className="text-[11px] tabular-nums text-ink-muted">score {a.score.score}</span>
                )}
              </div>
              {earnings?.headline && <p className="mt-1.5 text-[13px] font-semibold text-ink">{earnings.headline}</p>}
              {a.answer && <p className="mt-1.5 text-[13px] read-body">{a.answer.replace(/\s*\[[A-Za-z0-9_]+\]/g, '')}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <ReadMoreButton open={card} onToggle={() => setCard((c) => !c)} label="Show Full Card" lessLabel="Hide Card" />
                <GoLink href={stockHref(r.code, account)} onClick={onOpen}>
                  Open {displayCode(r.code)}
                </GoLink>
              </div>
            </div>
          )}
          {card && r.status === 'done' && (
            <div className="@container/ask mt-2">
              <AssessmentCard r={r} animate />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AiAssistant({ currentCode, account }: { currentCode: string | null; account: Account }) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<AskStatus | null>(null)
  const [thread, setThread] = useState<AskResult[]>([])
  const [loaded, setLoaded] = useState(false)
  const [ticker, setTicker] = useState<string | null>(null)
  const [tickerHistory, setTickerHistory] = useState<AskResult[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [, record] = useRecentValues('ticker-search')
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const timers = useRef<number[]>([])
  const vv = useKeyboardViewport(open)
  useScrollLock(open)
  useSheetGestures(open && !window.matchMedia('(min-width: 1024px)').matches, overlay, sheet, scroller, () => setOpen(false))
  /** Close with a slide-down (the panel drops off the bottom edge, the backdrop
   *  fades), then unmount. Reduced motion closes at once. */
  const closing = useRef(false)
  const dismiss = () => {
    const el = sheet.current
    if (closing.current) return
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setOpen(false)
    closing.current = true
    el.style.transition = 'transform 0.24s cubic-bezier(0.4, 0, 1, 1), opacity 0.24s ease-in'
    el.style.transform = 'translateY(calc(100% + 1.5rem))'
    el.style.opacity = '0.6'
    const dim = overlay.current?.firstElementChild as HTMLElement | null
    if (dim) {
      dim.style.transition = 'opacity 0.24s ease-in'
      dim.style.opacity = '0'
    }
    window.setTimeout(() => {
      closing.current = false
      setOpen(false)
    }, 230)
  }
  // a press anywhere outside the panel closes it (desktop has no backdrop;
  // the page scrolling under it is fine, so scroll does not close it)
  useDismiss(sheet, dismiss, { active: open, scroll: false })
  const asked = useRef<number | null>(null) // the question asked in this session, awaiting its answer

  // Load the history the first time it opens; refresh the plan status each open.
  useEffect(() => {
    if (!open) return
    getAskStatus().then(setStatus).catch(() => setStatus(null))
    if (!loaded) {
      getAskRecent(8)
        .then((rows) => {
          setThread((t) => [...rows.reverse(), ...t.filter((x) => !rows.some((r) => r.id === x.id))])
          setLoaded(true)
          rows.filter((r) => r.status !== 'done' && r.status !== 'error').forEach((r) => follow(r.id))
        })
        .catch(() => {})
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismiss()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  // keep the newest turn in view
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [thread, open, ticker])

  useEffect(() => {
    if (!ticker) return setTickerHistory([])
    getAskHistory(ticker, 20).then(setTickerHistory).catch(() => setTickerHistory([]))
  }, [ticker])

  const upsert = (r: AskResult) => setThread((t) => (t.some((x) => x.id === r.id) ? t.map((x) => (x.id === r.id ? r : x)) : [...t, r]))

  const follow = (id: number) => {
    getAsk(id)
      .then((r) => {
        upsert(r)
        if (r.status === 'done' || r.status === 'error') {
          // answered: clear the ticker so the next question starts fresh
          // (a failed one keeps it, to retry)
          if (asked.current === id) {
            asked.current = null
            if (r.status === 'done') setTicker(null)
          }
          getAskStatus().then(setStatus).catch(() => {})
          if (r.code === ticker) getAskHistory(r.code, 20).then(setTickerHistory).catch(() => {})
        } else {
          timers.current.push(window.setTimeout(() => follow(id), 1500))
        }
      })
      .catch(() => timers.current.push(window.setTimeout(() => follow(id), 3000)))
  }

  const running = thread.some((r) => r.status !== 'done' && r.status !== 'error')
  const left = status ? Math.max(0, status.cap - status.used_today) : null
  const today = localDay(new Date())
  const askedToday = new Set(
    [...tickerHistory, ...thread.filter((r) => r.code === ticker)]
      .filter((h) => h.status !== 'error' && localDay(new Date(h.created_at)) === today)
      .map((h) => h.question),
  )

  const earningsQs = useEarningsQuestions(ticker)
  const [typedQ, setTypedQ] = useState('')
  const ask = (question: string) => {
    if (!ticker || running) return
    setErr(null)
    askQuestion(ticker, question)
      .then(({ id }) => {
        setTypedQ('')
        upsert({
          id, code: ticker, question, status: 'gathering', created_at: new Date().toISOString(),
          finished_at: null, duration_s: null, model: null, answer: null, removed: 0, error: null,
        })
        asked.current = id
        follow(id)
      })
      .catch((e: Error) => setErr(e.message.replace(/^\d+:\s*/, '')))
  }

  return (
    <>
      {/* the top slot of the bottom-right floating column (layout/FloatStack) */}
      {!open && (
        <FloatSlot name="lens">
          <FloatPill
            onClick={() => setOpen(true)}
            ariaLabel="Ask Lens, the AI analyst"
            label="Ask Lens"
            icon={<LensOrb size={28} busy={running} />}
          />
        </FloatSlot>
      )}

      {open && (
        <div ref={overlay} className="fixed inset-0 z-[60] overscroll-none lg:pointer-events-none">
          <div className="absolute inset-0 bg-black/50 lg:hidden" onClick={dismiss} />
          <section
            ref={sheet}
            role="dialog"
            aria-label="Lens AI analyst"
            // phone: sits on the keyboard (visual viewport), never under it
            style={vv ? { height: vv.height, bottom: vv.bottom } : undefined}
            className="ui-rise pointer-events-auto absolute inset-x-0 bottom-0 flex h-[85dvh] flex-col overflow-hidden rounded-t-2xl border border-hairline bg-page shadow-2xl lg:inset-x-auto lg:bottom-5 lg:right-5 lg:h-[min(42rem,85vh)] lg:w-[27rem] lg:rounded-2xl"
          >
            <div
              aria-hidden
              className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[120%] -translate-x-1/2 opacity-25 blur-3xl"
              style={{ background: `conic-gradient(from 90deg, ${LENS_BLUE}, ${LENS_GOLD}, ${LENS_GREEN}, ${LENS_BLUE})` }}
            />
            <header
              data-sheet-handle
              onClick={dismiss}
              title="Close Lens"
              className="relative flex cursor-pointer touch-none select-none items-center gap-3 border-b border-hairline px-4 py-3 lg:touch-auto"
            >
              <span aria-hidden className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-edge lg:hidden" />
              <LensOrb size={36} busy={running} />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold text-ink">Lens</p>
                <p className="truncate text-[10.5px] text-ink-muted">
                  {status == null
                    ? 'AI analyst'
                    : status.ready
                      ? `AI analyst · ${left} of ${status.cap} left today · no charge`
                      : status.reason}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  dismiss()
                }}
                aria-label="Close"
                className="rounded-full p-1.5 text-ink-muted hover:bg-surface hover:text-ink"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                </svg>
              </button>
            </header>

            <div ref={scroller} className="relative min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4">
              <div className="flex gap-2">
                <LensOrb size={24} />
                <div className="rounded-2xl rounded-tl-md border border-hairline bg-surface px-3 py-2 text-[13px] read-body">
                  Hi, I'm Lens. Pick a stock, then a question. I score it with the app's own data and explain the score.
                  I only see public market data, never your account.
                </div>
              </div>
              {thread.map((r) => (
                <Turn key={r.id} r={r} account={account} onOpen={dismiss} />
              ))}
              {err && <p className="text-center text-[12px] text-down">{err}</p>}
            </div>

            <div className={`relative border-t border-hairline bg-page px-4 pt-3 ${vv?.keyboard ? 'pb-3' : 'pb-[calc(env(safe-area-inset-bottom)+0.75rem)]'}`}>
              {ticker ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex min-w-0 max-w-[60%] items-center gap-1.5 rounded-full border border-edge bg-surface py-1 pl-1 pr-1.5">
                      <TickerLogo symbol={symOf(ticker)} size={20} />
                      <span className="min-w-0 truncate text-[13px] font-semibold text-ink">{displayCode(ticker)}</span>
                      <button
                        type="button"
                        onClick={() => setTicker(null)}
                        aria-label="Change ticker"
                        className="shrink-0 rounded-full px-1 text-ink-muted hover:text-ink"
                      >
                        ×
                      </button>
                    </span>
                    <span className="text-[11px] text-ink-muted">Pick or type a question</span>
                  </div>
                  <EarningsChips q={earningsQs} askedToday={askedToday} disabled={running || !status?.ready || left === 0} onAsk={ask} wrap />
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTIONS.map((s) => {
                      const done = askedToday.has(s)
                      return (
                        <button
                          key={s}
                          type="button"
                          disabled={done || running || !status?.ready || left === 0}
                          onClick={() => ask(s)}
                          title={done ? 'Already asked today for this ticker. It can be asked again tomorrow.' : undefined}
                          className={`rounded-full border px-3 py-1.5 text-[12px] transition disabled:cursor-not-allowed ${
                            done
                              ? 'border-hairline text-ink-muted/70'
                              : 'border-[#7cc0ff]/40 bg-[#2a62b8]/10 text-ink hover:bg-[#2a62b8]/25 disabled:opacity-40'
                          }`}
                        >
                          {done && <span className="mr-1 text-up">✓</span>}
                          {s}
                        </button>
                      )
                    })}
                  </div>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (typedQ.trim()) ask(typedQ.trim())
                    }}
                  >
                    <input
                      value={typedQ}
                      onChange={(e) => setTypedQ(e.target.value)}
                      maxLength={300}
                      placeholder={`Ask anything about ${displayCode(ticker)}…`}
                      title={'Lens can use:\n**Price:** 52-week range, chart signals, RSI, live setups\n**Financials:** 5 fiscal years and the last 4 quarters (revenue, margin, profit, EPS, cash flow)\n**Valuation:** P/E, fair value, moat\n**Earnings:** beats and misses, next report\n**News:** the latest headlines\nOne stock per question, and it says so when the app has no data.'}
                      aria-label={`Ask a question about ${displayCode(ticker)}`}
                      className="min-w-0 flex-1 rounded-xl border border-edge bg-surface px-3 py-2 text-[14px] text-ink placeholder:text-ink-muted focus:border-ink-muted focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!typedQ.trim() || running || !status?.ready || left === 0}
                      className="shrink-0 rounded-xl bg-[#2a62b8] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#3a74cc] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {running ? 'Asking…' : 'Ask'}
                    </button>
                  </form>
                </div>
              ) : (
                <TickerPicker
                  currentCode={currentCode}
                  onPick={(c) => {
                    record(c)
                    setTicker(c)
                  }}
                />
              )}
            </div>
          </section>
        </div>
      )}
    </>
  )
}

/** Phone only (< lg): the sheet's height and bottom offset from the VISUAL
 *  viewport, so when the keyboard opens the sheet sits on top of it instead of
 *  being covered (iOS keeps fixed elements on the layout viewport). */
function useKeyboardViewport(active: boolean): { height: number; bottom: number; keyboard: boolean } | null {
  const [v, setV] = useState<{ height: number; bottom: number; keyboard: boolean } | null>(null)
  useEffect(() => {
    const vp = window.visualViewport
    if (!active || !vp || window.matchMedia('(min-width: 1024px)').matches) {
      setV(null)
      return
    }
    const update = () => {
      const bottom = Math.max(0, window.innerHeight - vp.height - vp.offsetTop)
      const keyboard = bottom > 80
      // keyboard up: use nearly all the visible space; down: the usual 85%
      setV({ height: Math.round(keyboard ? vp.height - 8 : vp.height * 0.85), bottom: Math.round(bottom), keyboard })
    }
    update()
    vp.addEventListener('resize', update)
    vp.addEventListener('scroll', update)
    return () => {
      vp.removeEventListener('resize', update)
      vp.removeEventListener('scroll', update)
    }
  }, [active])
  return v
}
