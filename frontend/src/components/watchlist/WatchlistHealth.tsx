import { useCallback, useEffect, useMemo, useState } from 'react'
import { fresh, getWatchlistHealth, moveWatchlist } from '../../api/client'
import { stockHref } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { pushToast } from '../../lib/toast'
import type { Account, HealthFlagKind, HealthItem, WatchlistHealth as Health } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { InfoTip } from '../ui/Tooltip'
import { SkeletonRows } from '../ui/Skeleton'

/* Watchlist Health: the five-stage funnel (Inbox → Wait for Price / Wait for
 * Turn → Ready, plus Trade Setups) and every stock checked against its rules,
 * each problem with a one-click fix that edits the moomoo lists (synced to the
 * moomoo apps). Backend: services/watchlist_health.py. */

const KIND: Record<HealthFlagKind, { label: string; tone: string; tip: string }> = {
  stage: { label: 'Stage Fit', tone: 'text-brand', tip: 'The data says it belongs in another stage: discount gone, trend turned, or discount opened up' },
  held: { label: 'Held', tone: 'text-ink-2', tip: 'You own it: Positions already tracks it, so it can leave the watchlists' },
  duplicate: { label: 'On 2+ Lists', tone: 'text-warn', tip: 'One stock, one stage: keep it on a single list' },
  legacy: { label: 'Old List', tone: 'text-warn', tip: 'On a list outside the five stages: move it into a stage or remove it' },
  no_alert: { label: 'No Alert', tone: 'text-down', tip: 'Waiting with no trigger: set the price (or line) that would make you act' },
  stale: { label: 'Stale', tone: 'text-down', tip: 'Too long in one stage (Inbox 7 days, Trade Setups 21, others 60): decide or remove' },
}
const ORDER: HealthFlagKind[] = ['stage', 'held', 'duplicate', 'legacy', 'no_alert', 'stale']
const STAGE_TONE: Record<string, string> = {
  Inbox: '#94a3b8',
  'Wait for Price': '#d6a03a',
  'Wait for Turn': '#a78bfa',
  Ready: '#22c55e',
  'Trade Setups': '#38bdf8',
}

const RULES = `Inbox: new ideas, decided within 7 days.
Wait for Price: worth owning, priced too high. Alert at your buy price.
Wait for Turn: good and cheap, trend still down.
Ready: 10%+ below fair value and the trend turned up.
Trade Setups: swings, gone after 21 days.
One stock, one list: moving it is how it progresses.
Every waiting stock needs an alert.
Weekly: clear the Inbox, promote and demote. Monthly: delete what hasn't moved in 60 days.`

function ScoreRing({ score }: { score: number }) {
  const r = 26
  const c = 2 * Math.PI * r
  const color = score >= 80 ? '#22c55e' : score >= 50 ? '#fab219' : '#d03b3b'
  return (
    <svg viewBox="0 0 64 64" className="h-16 w-16 shrink-0" aria-label={`Health score ${score}`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-page" />
      <circle
        cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
        strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 32 32)"
      />
      <text x="32" y="37" textAnchor="middle" className="fill-ink text-[15px] font-bold">{score}</text>
    </svg>
  )
}

/** The one action that fixes the most for this stock. */
function fixFor(i: HealthItem, stages: Set<string>): { label: string; from: string[]; to: string | null } | null {
  const kinds = new Set(i.flags.map((f) => f.kind))
  if (kinds.has('held')) return { label: 'Remove (held)', from: i.lists, to: null }
  const fit = i.flags.find((f) => f.kind === 'stage')
  if (fit?.to) return { label: `Move to ${fit.to}`, from: i.lists, to: fit.to }
  const inStage = i.lists.filter((l) => stages.has(l))
  if ((kinds.has('duplicate') || kinds.has('legacy')) && inStage.length > 0) {
    const others = i.lists.filter((l) => l !== inStage[0])
    if (others.length) return { label: `Keep in ${inStage[0]} only`, from: others, to: null }
  }
  if (kinds.has('stale') && inStage.length) return { label: 'Remove', from: i.lists, to: null }
  return null
}

export function WatchlistHealth({ account, onChanged }: { account: Account; onChanged?: () => void }) {
  const confirm = useConfirm()
  const [h, setH] = useState<Health | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [kind, setKind] = useState<HealthFlagKind | 'all'>('all')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback((bypass = false) => {
    setErr(null)
    ;(bypass ? fresh(getWatchlistHealth) : getWatchlistHealth())
      .then(setH)
      .catch((e: Error) => setErr(e.message))
  }, [])
  useEffect(() => load(), [load])

  const stageNames = useMemo(() => new Set((h?.stages ?? []).map((s) => s.name)), [h])
  const flagged = useMemo(
    () =>
      (h?.items ?? [])
        .filter((i) => i.flags.length && (kind === 'all' || i.flags.some((f) => f.kind === kind)))
        .sort((a, b) => ORDER.indexOf(a.flags[0].kind) - ORDER.indexOf(b.flags[0].kind) || a.code.localeCompare(b.code)),
    [h, kind],
  )

  const apply = async (i: HealthItem, from: string[], to: string | null, label: string) => {
    if (!to) {
      const ok = await confirm({
        title: `${label}: ${displayCode(i.code)}`,
        message: `Removes ${displayCode(i.code)} from ${from.join(', ')} in moomoo (your moomoo apps too).`,
        confirmLabel: 'Remove',
        tone: 'danger',
      })
      if (!ok) return
    }
    setBusy(i.code)
    try {
      // the first removal carries the add (add first, so a failure never loses it)
      for (const [n, f] of (from.length ? from : [null]).entries()) await moveWatchlist(i.code, f, n === 0 ? to : null)
      pushToast(`${displayCode(i.code)}: ${to ? `moved to ${to}` : 'removed'}`, { tone: 'success' })
      onChanged?.()
      load(true)
    } catch (e) {
      pushToast(`Couldn't update ${displayCode(i.code)}: ${(e as Error).message}`, { tone: 'error' })
    } finally {
      setBusy(null)
    }
  }

  if (err) return <p className="rounded-xl border border-hairline bg-surface p-4 text-[13px] text-down">Couldn’t check the watchlists: {err}</p>
  if (!h)
    return (
      <div className="rounded-xl border border-hairline bg-surface p-3">
        <table className="w-full"><tbody><SkeletonRows cols={4} rows={6} /></tbody></table>
      </div>
    )

  const missing = h.stages.filter((s) => !s.exists)
  return (
    <div className="space-y-3">
      {/* score + what's wrong */}
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-hairline bg-surface p-4">
        <ScoreRing score={h.score} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
            Watchlist Health
            <InfoTip content={RULES} maxWidth="22rem" />
          </p>
          <p className="text-[12.5px] text-ink-muted">
            {h.stocks} stocks in {h.entries} list entries · {h.flagged === 0 ? 'all clean' : `${h.flagged} need attention`}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setKind('all')}
              className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${kind === 'all' ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:text-ink'}`}
            >
              All Issues {h.flagged}
            </button>
            {ORDER.filter((k) => h.counts[k]).map((k) => (
              <button
                key={k}
                type="button"
                title={KIND[k].tip}
                onClick={() => setKind(k)}
                className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${kind === k ? 'border-brand/60 bg-brand/15 text-brand' : 'border-hairline text-ink-muted hover:text-ink'}`}
              >
                {KIND[k].label} {h.counts[k]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* the five stages with their caps */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        {h.stages.map((s) => {
          const color = STAGE_TONE[s.name] ?? '#7cc0ff'
          const fill = Math.min(100, (s.count / s.cap) * 100)
          return (
            <div key={s.name} className="min-w-0 rounded-xl border border-hairline bg-surface px-3 py-2.5" title={s.blurb}>
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[12.5px] font-semibold text-ink">
                  <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: color }} />
                  {s.name}
                </p>
                <span className={`shrink-0 text-[12px] font-semibold tabular-nums ${s.over ? 'text-down' : 'text-ink-2'}`}>
                  {s.exists ? `${s.count}/${s.cap}` : 'missing'}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-page">
                <div className="h-full rounded-full" style={{ width: `${fill}%`, background: s.over ? '#d03b3b' : color }} />
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-ink-muted">{s.blurb}</p>
            </div>
          )
        })}
      </div>

      {missing.length > 0 && (
        <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">
          Create {missing.map((s) => `“${s.name}”`).join(', ')} in the moomoo app (moomoo’s API can’t create lists).
        </p>
      )}
      {h.legacy_lists.some((l) => l.count > 0) && (
        <p className="rounded-lg border border-hairline bg-surface px-3 py-2 text-[12.5px] text-ink-muted">
          Old lists still holding stocks:{' '}
          {h.legacy_lists.filter((l) => l.count > 0).map((l) => `${l.name} (${l.count})`).join(' · ')}
        </p>
      )}
      {h.legacy_lists.length > 0 && h.legacy_lists.every((l) => l.count === 0) && (
        <p className="rounded-lg border border-hairline bg-surface px-3 py-2 text-[12.5px] text-ink-muted">
          These old lists are empty, so you can delete them in the moomoo app: {h.legacy_lists.map((l) => l.name).join(', ')}.
        </p>
      )}

      {/* the stocks that need something */}
      {flagged.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface p-6 text-center text-[13px] text-ink-muted">Nothing to fix here. 🎯</p>
      ) : (
        <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-surface">
          {flagged.map((i) => {
            const fix = fixFor(i, stageNames)
            return (
              <li key={i.code} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <a href={stockHref(i.code, account)} className="text-[13.5px] font-semibold text-ink ticker-link">
                      {displayCode(i.code)}
                    </a>
                    <span className="truncate text-[11.5px] text-ink-muted">{i.name}</span>
                    {i.lists.map((l) => (
                      <span
                        key={l}
                        className="rounded-full border px-1.5 py-px text-[10.5px]"
                        style={stageNames.has(l) ? { color: STAGE_TONE[l], borderColor: `${STAGE_TONE[l]}66` } : undefined}
                      >
                        {l}
                        {i.days[l] != null && i.days[l] > 0 ? ` · ${i.days[l]}d` : ''}
                      </span>
                    ))}
                    {i.discount != null && (
                      <span className={`text-[11px] tabular-nums ${i.discount <= -10 ? 'text-up' : i.discount > 15 ? 'text-down' : 'text-ink-muted'}`}>
                        {i.discount > 0 ? '+' : ''}
                        {i.discount.toFixed(0)}% vs FV
                      </span>
                    )}
                    {i.verdict && <span className="text-[11px] text-ink-muted">· {i.verdict}</span>}
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {i.flags.map((f, n) => (
                      <li key={n} className="text-[12px] leading-snug text-ink-2">
                        <span className={`mr-1.5 font-semibold ${KIND[f.kind].tone}`}>{KIND[f.kind].label}</span>
                        {f.text}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {i.flags.some((f) => f.kind === 'no_alert') && (
                    <a
                      href={stockHref(i.code, account)}
                      className="rounded-lg border border-edge px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:text-ink"
                    >
                      Set Alert
                    </a>
                  )}
                  {fix && (
                    <button
                      type="button"
                      disabled={busy === i.code}
                      onClick={() => void apply(i, fix.from, fix.to, fix.label)}
                      className="rounded-lg border border-brand/50 bg-brand/10 px-2.5 py-1 text-[11.5px] font-semibold text-brand hover:bg-brand/20 disabled:opacity-40"
                    >
                      {busy === i.code ? 'Saving…' : fix.label}
                    </button>
                  )}
                  {!fix && i.lists.length > 0 && (
                    <button
                      type="button"
                      disabled={busy === i.code}
                      onClick={() => void apply(i, i.lists, null, 'Remove')}
                      className="rounded-lg border border-edge px-2.5 py-1 text-[11.5px] font-semibold text-ink-muted hover:text-down disabled:opacity-40"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
