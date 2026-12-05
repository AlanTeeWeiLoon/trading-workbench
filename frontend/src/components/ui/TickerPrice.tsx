import { useEffect, useSyncExternalStore } from 'react'
import { getQuotes } from '../../api/client'
import { QUOTE_POLL } from '../../lib/marketClock'
import { money } from '../../lib/format'
import type { Quote } from '../../types'
import { pickExtendedHours } from './ExtendedHours'

/* The latest price beside a ticker on the cards that lead to a buy or sell
 * (Position Analyzer, Signals). Every TickerPrice on screen shares ONE quote
 * read: codes asked for in the same tick are batched into a single getQuotes
 * call, and the set is re-read on the app's quote pace (QUOTE_POLL: a minute in
 * the US session, 15 min outside) while anything is still showing. */

const quotes = new Map<string, Quote>()
const wanted = new Map<string, number>() // code -> mounted count
const listeners = new Set<() => void>()
let version = 0
let batch: ReturnType<typeof setTimeout> | null = null
let poll: ReturnType<typeof setTimeout> | null = null

function emit() {
  version++
  listeners.forEach((l) => l())
}

async function load(codes: string[]) {
  if (!codes.length) return
  try {
    for (const q of await getQuotes(codes)) quotes.set(q.code, q)
    emit()
  } catch {
    /* keep the last prices; the next poll tries again */
  }
}

function schedulePoll() {
  if (poll) clearTimeout(poll)
  poll = setTimeout(() => {
    poll = null
    if (!wanted.size) return
    void load([...wanted.keys()]).finally(schedulePoll)
  }, QUOTE_POLL())
}

function want(code: string) {
  wanted.set(code, (wanted.get(code) ?? 0) + 1)
  if (quotes.has(code) && poll) return
  // gather every code mounted in this tick into one read
  if (!batch)
    batch = setTimeout(() => {
      batch = null
      void load([...wanted.keys()].filter((c) => !quotes.has(c)))
      if (!poll) schedulePoll()
    }, 0)
}

function unwant(code: string) {
  const n = (wanted.get(code) ?? 1) - 1
  if (n > 0) wanted.set(code, n)
  else wanted.delete(code)
  if (!wanted.size && poll) {
    clearTimeout(poll)
    poll = null
  }
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The shared live quote for one code (null until the first read lands). */
export function useLiveQuote(code: string | null | undefined): Quote | null {
  useEffect(() => {
    if (!code) return
    want(code)
    return () => unwant(code)
  }, [code])
  useSyncExternalStore(subscribe, () => version)
  return code ? (quotes.get(code) ?? null) : null
}

/** "$245.30 +1.2%" in quiet text, plus the pre-market / after-hours print when
 *  one is live ("· AH $246.10"). Meant to sit right after a ticker's name. */
export function TickerPrice({ code, className = '' }: { code: string; className?: string }) {
  const q = useLiveQuote(code)
  if (!q || q.last_price == null) return null
  const chg = q.change_pct
  const raw = pickExtendedHours(q)
  // no extended-hours trade yet: its "print" is just the last price at +0.00%
  const ext = raw && Math.abs(raw.price - q.last_price) >= 0.005 ? raw : null
  const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : v >= 0 ? 'text-up' : 'text-down')
  const pct = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
  return (
    <span
      className={`inline-flex items-baseline gap-1 whitespace-nowrap text-[11.5px] font-medium tabular-nums text-ink-2 ${className}`}
      title={`Latest price${ext ? ` · ${ext.full} ${money(ext.price)}` : ''}`}
    >
      {money(q.last_price)}
      {chg != null && <span className={`text-[10.5px] ${tone(chg)}`}>{pct(chg)}</span>}
      {ext && (
        <span className="text-[10.5px] text-ink-muted">
          · {ext.session === 'pre' ? 'Pre' : 'AH'} {money(ext.price)}
          {ext.changePct != null && <span className={`ml-0.5 ${tone(ext.changePct)}`}>{pct(ext.changePct)}</span>}
        </span>
      )}
    </span>
  )
}
