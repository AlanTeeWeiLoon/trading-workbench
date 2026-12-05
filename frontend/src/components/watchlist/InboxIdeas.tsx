import { useCallback, useEffect, useState } from 'react'
import {
  addToWatchlist,
  dismissInboxIdea,
  fresh,
  getInboxIdeas,
  refreshInboxIdeas,
  type InboxIdea,
  type InboxIdeas as Ideas,
  type InboxReason,
} from '../../api/client'
import { pushToast } from '../../lib/toast'
import type { Account } from '../../types'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { InfoTip } from '../ui/Tooltip'
import { SkeletonRows } from '../ui/Skeleton'

/* Watchlist Ideas: stocks worth a look TODAY that aren't on any watchlist or held,
 * each with the hints that picked it. One click adds it to the Inbox stage
 * (moomoo list), Dismiss hides it for 30 days. Built in the background once a
 * day from local data (backend services/inbox_suggest.py). */

const KIND: Record<InboxReason['kind'], { label: string; color: string; tip: string }> = {
  consensus: { label: 'Consensus', color: '#2ec5d3', tip: '2+ Insight sources named it in the last 4 days, mostly not bearish' },
  source: { label: 'Accurate Source', color: '#a78bfa', tip: 'A fresh bullish call from a source whose measured bullish win rate is 55%+ (Source Accuracy)' },
  chart: { label: 'Chart Ready', color: '#22c55e', tip: 'Signal Summary says READY: a measured strategy setup filled, inside its entry window' },
  value: { label: 'Turned Cheap', color: '#d6a03a', tip: 'Crossed into undervalued (10%+ below fair value) at the latest fair-value import' },
  theme: { label: 'Hot Theme', color: '#ec6fae', tip: "Leads one of this week's hottest themes on moomoo's heat map" },
}

const HELP = `Watchlist Ideas
Stocks worth a look today that aren't on a watchlist or held yet, and the list each one fits.
Fits: the same rules as Health (fresh fill: Trade Setups, cheap and trending up: Ready, cheap but not turned: Wait for Turn, a moat but not cheap: Wait for Price)
Consensus: 2+ Insight sources in 4 days (3 points, 4 with 3+ sources)
Accurate Source: a bullish call from a source with a measured 55%+ win rate (2 points)
Chart Ready: a measured strategy setup just filled (2 points)
Turned Cheap: newly 10%+ below fair value (1 point)
Hot Theme: leads a hot theme this week (1 point)
Not a buy signal: add it to the list it fits, or to the Inbox to decide within 7 days.`

function ago(iso: string | null): string {
  if (!iso) return ''
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

// the same stage colours as Watchlist Health
const STAGE_TONE: Record<string, string> = {
  'Wait for Price': '#d6a03a',
  'Wait for Turn': '#a78bfa',
  Ready: '#22c55e',
  'Trade Setups': '#38bdf8',
}

function Card({ it, account, busy, onAdd, onDismiss }: {
  it: InboxIdea
  account: Account
  busy: boolean
  onAdd: (group: string) => void
  onDismiss: () => void
}) {
  const tone = it.stage ? STAGE_TONE[it.stage] ?? '#94a3b8' : null
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface p-3">
      <div className="flex items-start gap-2.5">
        <TickerLogo symbol={it.symbol} size={34} rounded="rounded-lg" />
        <div className="min-w-0 flex-1">
          <TickerLink code={it.code} account={account} className="text-[15px] font-bold text-ink">
            {it.symbol}
          </TickerLink>
          {it.name && <p className="truncate text-[11.5px] text-ink-muted">{it.name}</p>}
        </div>
        <span
          className="shrink-0 rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-brand"
          title={`Score: ${it.score}\nPoints from every kind of hint that picked it`}
        >
          {it.score} pt{it.score === 1 ? '' : 's'}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {it.kinds.map((k) => (
          <span
            key={k}
            title={`${KIND[k].label}\n${KIND[k].tip}`}
            className="rounded-full border px-1.5 py-px text-[10.5px] font-semibold"
            style={{ color: KIND[k].color, borderColor: `color-mix(in srgb, ${KIND[k].color} 45%, transparent)` }}
          >
            {KIND[k].label}
          </span>
        ))}
      </div>
      <ul className="flex-1 space-y-1 text-[12px] leading-snug text-ink-2">
        {it.reasons.map((r, i) => (
          <li key={i} className="flex gap-1.5">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: KIND[r.kind].color }} />
            <span className="min-w-0">
              {r.text}
              {r.url && (
                <a href={r.url} target="_blank" rel="noreferrer" className="ml-1 text-ink-muted hover:text-brand">
                  ↗
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
      {it.stage && tone && (
        <p className="rounded-lg px-2 py-1 text-[11.5px] leading-snug" style={{ background: `color-mix(in srgb, ${tone} 12%, transparent)` }}>
          <span className="font-semibold" style={{ color: tone }}>Fits {it.stage}</span>
          {it.stage_why && <span className="text-ink-muted"> · {it.stage_why}</span>}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-1.5 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          title={'Dismiss\nHide this idea for 30 days'}
          className="rounded-md border border-edge px-2.5 py-1 text-[12px] text-ink-muted hover:text-ink disabled:opacity-50"
        >
          Dismiss
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAdd('Inbox')}
          title={'Add to Inbox\nPuts it on your moomoo Inbox list; decide within 7 days'}
          className={
            it.stage
              ? 'rounded-md border border-brand/50 px-2.5 py-1 text-[12px] font-semibold text-brand hover:bg-brand/10 disabled:opacity-50'
              : 'rounded-md bg-brand px-2.5 py-1 text-[12px] font-semibold text-on-brand hover:opacity-90 disabled:opacity-50'
          }
        >
          {busy ? 'Adding…' : '+ Inbox'}
        </button>
        {it.stage && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdd(it.stage as string)}
            title={`Add to ${it.stage}\nStraight onto that moomoo list: the data already says where it fits`}
            className="rounded-md bg-brand px-2.5 py-1 text-[12px] font-semibold text-on-brand hover:opacity-90 disabled:opacity-50"
          >
            {busy ? 'Adding…' : `+ ${it.stage}`}
          </button>
        )}
      </div>
    </article>
  )
}

export function InboxIdeas({ account, onAdded }: { account: Account; onAdded?: () => void }) {
  const [data, setData] = useState<Ideas | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    fresh(() => getInboxIdeas())
      .then((d) => {
        setData(d)
        setErr(null)
      })
      .catch((e) => setErr(String(e?.message ?? e)))
  }, [])
  useEffect(load, [load])
  // while the server builds today's list, check back every 8 s
  useEffect(() => {
    if (!data?.building) return
    const t = window.setTimeout(load, 8000)
    return () => window.clearTimeout(t)
  }, [data, load])

  const drop = (code: string) => setData((d) => (d ? { ...d, items: d.items.filter((x) => x.code !== code) } : d))
  const add = async (it: InboxIdea, group: string) => {
    setBusy(it.code)
    try {
      await addToWatchlist(group, it.code)
      drop(it.code)
      onAdded?.()
      pushToast(`${it.symbol} added to ${group}`, { tone: 'success' })
    } catch (e) {
      pushToast(`Couldn't add ${it.symbol}: ${String((e as Error)?.message ?? e)}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }
  const dismiss = async (it: InboxIdea) => {
    setBusy(it.code)
    try {
      await dismissInboxIdea(it.code)
      drop(it.code)
    } finally {
      setBusy(null)
    }
  }
  // A Refresh rebuilds on the server (~30 s): the button spins while it
  // runs, and a toast says when the new list is in and how many ideas it has.
  const [refreshing, setRefreshing] = useState(false)
  const rebuild = async () => {
    // marked building BEFORE the call, so the "updated" toast can't fire on
    // the not-yet-building data in between
    setData((d) => (d ? { ...d, building: true } : d))
    setRefreshing(true)
    try {
      await refreshInboxIdeas()
      pushToast('Refreshing ideas: reading today\'s hints (about 30 s)', { tone: 'info' })
      window.setTimeout(load, 3000)
    } catch (e) {
      setRefreshing(false)
      setData((d) => (d ? { ...d, building: false } : d))
      pushToast(`Couldn't refresh: ${String((e as Error)?.message ?? e)}`, { tone: 'error' })
    }
  }
  useEffect(() => {
    if (!refreshing || !data || data.building) return
    setRefreshing(false)
    const n = data.items.length
    pushToast(n ? `Ideas updated: ${n} idea${n === 1 ? '' : 's'} worth a look` : 'Ideas updated: nothing new today', { tone: 'success' })
  }, [data, refreshing])
  const busyRefresh = refreshing || !!data?.building

  return (
    <section id="ideas" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-bold text-ink">Watchlist Ideas</h2>
        {(data?.items.length ?? 0) > 0 && (<InfoTip content={HELP} />)}
        <span className="text-[12px] text-ink-muted">
          {data?.building ? 'Building today’s list…' : data?.built_at ? `Updated ${ago(data.built_at)}` : ''}
        </span>
        <button
          type="button"
          onClick={rebuild}
          disabled={busyRefresh}
          title={'Refresh\nRe-read today\'s hints and rebuild the list (about 30 s)'}
          className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-edge px-2.5 py-1 text-[12px] text-ink-2 transition hover:border-brand/50 hover:text-ink disabled:cursor-wait disabled:border-brand/40 disabled:text-brand"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 ${busyRefresh ? 'animate-spin' : ''}`} aria-hidden>
            <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
          </svg>
          {busyRefresh ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {err ? (
        <p className="rounded-xl border border-down/40 bg-surface p-4 text-sm text-down">{err}</p>
      ) : data === null ? (
        <div className="rounded-xl border border-hairline bg-surface px-2 pb-2">
          <table className="w-full text-sm">
            <tbody>
              <SkeletonRows cols={4} rows={5} />
            </tbody>
          </table>
        </div>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface p-8 text-center text-sm text-ink-muted">
          {data.building ? 'Reading today’s hints… this takes about half a minute.' : 'No new ideas today: every hinted stock is already on a list, held or dismissed.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {data.items.map((it) => (
            <Card
              key={it.code}
              it={it}
              account={account}
              busy={busy === it.code}
              onAdd={(g) => add(it, g)}
              onDismiss={() => dismiss(it)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
