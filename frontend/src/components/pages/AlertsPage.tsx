import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deleteAlert, getAlerts, getCandles, updateAlert } from '../../api/client'
import { usePolling } from '../../hooks/usePolling'
import { useTickerTags } from '../../hooks/useTickerTags'
import { displayCode, money } from '../../lib/format'
import { ago } from '../../lib/freshness'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import { openTicket } from '../../lib/orderTicket'
import { AlertEditor, type AlertDraft } from '../alerts/AlertEditor'
import { AlertSuggestions } from '../alerts/AlertSuggestions'
import { useConfirm } from '../ui/ConfirmDialog'
import type { Account, Alert, AlertChange } from '../../types'
import { AlertLevelsChart, type AlertLevel } from '../charts/Charts'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills, type FilterOption } from '../ui/FilterPills'
import { Hint } from '../ui/Hint'
import { PageIcon } from '../ui/PageIcon'
import { SkeletonBar } from '../ui/Skeleton'
import { StatTile } from '../ui/StatTile'
import { TickerLink } from '../ui/TickerLink'
import { TickerTags } from '../ui/TickerTags'
import { useLocalState } from '../../hooks/usePersistentState'
import { ExpandIcon } from '../ui/Disclosure'
import { focusAnchor } from '../../lib/focusAnchor'

/* A triage board, not a list.
 *
 * The page answers one question — WHICH ALERT IS ABOUT TO FIRE — so everything
 * is organised by distance to the trigger. The old page sorted alphabetically,
 * which is the one ordering that guarantees the urgent alert is wherever you
 * aren't looking, and printed the distance as plain grey text identical in
 * weight to the freq badge beside it.
 *
 * So: alerts are bucketed into proximity BANDS, the bands are the page's
 * spine, and inside a card every level is drawn on a shared price ladder
 * against the live price. The colour ramp is sequential (hot amber -> cool
 * grey) because proximity is a magnitude; up/down green/red stays reserved for
 * the DIRECTION a price has to move, so the two encodings never compete.
 *
 * Alerts can be added, edited, paused and deleted from here — every write
 * goes straight to moomoo, so they fire on your phone. The controls grey out
 * (rather than vanish) whenever the server is out of reach.
 */

type BandKey = 'imminent' | 'close' | 'watching' | 'distant' | 'unknown'

const BANDS: { key: BandKey; label: string; range: string; dot: string; text: string }[] = [
  { key: 'imminent', label: 'Imminent', range: 'within 1%', dot: 'bg-warn', text: 'text-warn' },
  { key: 'close', label: 'Close', range: '1–3%', dot: 'bg-warn/60', text: 'text-warn/80' },
  { key: 'watching', label: 'Watching', range: '3–10%', dot: 'bg-ink-2', text: 'text-ink-2' },
  { key: 'distant', label: 'Distant', range: 'over 10%', dot: 'bg-edge', text: 'text-ink-muted' },
  {
    key: 'unknown',
    label: 'No Price',
    range: 'not quoted',
    dot: 'bg-edge',
    text: 'text-ink-muted',
  },
]
const BAND_OF = new Map(BANDS.map((b) => [b.key, b]))

/* Every action on a card is a real button.
 *
 * They were bare text before, which on a dense grid read as body copy that
 * happened to be clickable — you could not tell Pause from the note beside it
 * without hovering. Bordered, same height, same padding, so a row of them
 * scans as a control group. `tone` only changes the ink; the frame stays put,
 * because a delete that also changes shape makes the row twitch on hover. */
const BTN =
  'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40'
const BTN_TONE = {
  quiet: 'border-edge text-ink-2 hover:border-ink-muted hover:text-ink',
  accent: 'border-brand/40 bg-brand/10 text-brand hover:bg-brand/20',
  danger: 'border-down/40 text-down/90 hover:bg-down/10 hover:text-down',
} as const

const Spinner = () => (
  <svg viewBox="0 0 24 24" className="h-3 w-3 animate-spin" fill="none" aria-hidden>
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-25" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
)

function bandOf(dist: number | null): BandKey {
  if (dist == null) return 'unknown'
  const d = Math.abs(dist)
  if (d <= 1) return 'imminent'
  if (d <= 3) return 'close'
  if (d <= 10) return 'watching'
  return 'distant'
}

/** PRICE_UP → 'Price ≥', BID_PRICE_DOWN → 'Bid ≤', … */
function describeType(t: string | null): { text: string; kind: AlertLevel['kind'] } {
  const s = (t ?? '').toUpperCase()
  const kind: AlertLevel['kind'] = s.includes('DOWN') ? 'down' : 'up'
  const words = s.replace(/_/g, ' ').toLowerCase().replace(' up', ' ≥').replace(' down', ' ≤')
  const text = words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Alert'
  return { text, kind }
}

/** The toast for a write — specific about what changed, and for a new alert,
 *  WHERE on the page it landed: an alert added from the suggestions at the top
 *  can file itself into a band far down the page, and "Alert set" alone leaves
 *  you scrolling to check it happened. */
function describeChange(c: AlertChange): string {
  const a = c.kind === 'patched' ? { ...c.alert, ...c.patch } : c.alert
  const what = `${displayCode(a.code)} ${describeType(a.reminder_type).text} ${money(a.value)}`
  if (c.kind === 'removed') return `Deleted · ${what}`
  if (c.kind === 'patched') {
    if ('enabled' in c.patch && Object.keys(c.patch).length === 1) {
      return `${c.patch.enabled ? 'Re-armed' : 'Paused'} · ${what}`
    }
    return `Updated · ${what}`
  }
  const dist = distancePct(a)
  const band = BAND_OF.get(bandOf(dist))!
  return dist == null
    ? `Alert set · ${what}`
    : `Alert set · ${what} — filed under ${band.label} (${signed(dist)})`
}

/** Signed % from the latest price to the alert level. */
function distancePct(a: Alert): number | null {
  if (a.value == null || a.last_price == null || a.last_price === 0) return null
  return ((a.value - a.last_price) / a.last_price) * 100
}

const signed = (d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)}%`

/* Where the price sits against its own alert levels — a bullet graph, not a gauge.
 *
 * The first version was a 1px hairline carrying two numbers, and they were the
 * WRONG two: the padded domain bounds (lo0 - pad, hi0 + pad), so the only text
 * on the chart was a pair of prices that don't exist anywhere. The values you
 * actually act on — the last trade, and the level it is walking towards —
 * weren't labelled at all. The track measured 1.48:1 against the card, which is
 * the palette validator's number rather than a guess, so it read as an empty
 * line with two specks on it.
 *
 * Stephen Few designed the bullet graph to replace exactly that failure mode:
 * gauges that "display too little information in too much space". So: a track
 * with real height for context, a FILLED SPAN from the price to the nearest
 * level (the distance to trigger, encoded as length), a threshold tick per
 * level, and direct labels on the two numbers that matter — nothing else.
 *
 * Direction is deliberately NOT carried by colour alone: red and green sit at
 * ΔE 4.1 under deuteranopia, i.e. the same colour. Here a level LEFT of the
 * marker needs a fall and one RIGHT needs a rise, so position carries the
 * direction and the hue merely agrees with it, with a ▲/▼ glyph on the label
 * as the third channel.
 *
 * The fill length is comparable only WITHIN a card, because the domain is this
 * stock's own levels — a 0.5% gap and a 40% gap can draw the same width on
 * their own cards. Comparing across stocks is what the proximity BANDS are
 * for. A per-row bar on a fixed 0-12% scale used to carry that, and was
 * dropped once this made it the second thing saying the same thing.
 */
/* The ladder's vertical rhythm, in pixels, so the marks and the labels can't
 * collide. TRACK is the bar; the "now" marker and the level ticks overshoot it
 * by their own overhang; each label row is tall enough to hold a 11px line
 * clear of that overhang. These were literals (h-5 / h-2.5 / -top-[7px] / h-6)
 * and the arithmetic between them was wrong by exactly the amount that put the
 * marker through the price text. */
const TRACK = 10
const MARK_OVERHANG = 6 // the "now" marker, above and below the track
const TICK_OVERHANG = 4 // the per-level threshold ticks
const PRICE_ROW = MARK_OVERHANG + 3 + 17 // overhang + gap + the price chip
const LEVEL_ROW = MARK_OVERHANG + 3 + 12 // overhang + gap + one 11px line

function PriceLadder({
  levels,
  last,
  band,
}: {
  levels: { value: number; kind: AlertLevel['kind']; label: string }[]
  last: number
  band: BandKey
}) {
  const values = [...levels.map((l) => l.value), last]
  const lo0 = Math.min(...values)
  const hi0 = Math.max(...values)
  // Pad so the outermost tick isn't welded to the edge; the `|| 1` covers a
  // single level sitting exactly on the price (a span of zero).
  const pad = Math.max((hi0 - lo0) * 0.18, hi0 * 0.004) || 1
  const lo = lo0 - pad
  const hi = hi0 + pad
  const pos = (v: number) => ((v - lo) / (hi - lo)) * 100

  const nearest = levels.reduce((best, l) =>
    Math.abs(l.value - last) < Math.abs(best.value - last) ? l : best,
  )
  const nowPos = pos(last)
  const nearPos = pos(nearest.value)
  const dist = ((nearest.value - last) / last) * 100
  const fill =
    band === 'imminent'
      ? 'bg-warn'
      : band === 'close'
        ? 'bg-warn/70'
        : band === 'watching'
          ? 'bg-ink-2/50'
          : 'bg-ink-muted/40'

  /* Keep a label attached to its mark without letting it run off the card.
   * Centring everything would clip the first or last characters at the ends,
   * which the mark spec rules out — so the end labels flip to edge-aligned
   * instead of being nudged away from the thing they label. */
  const anchor = (p: number) =>
    p < 12 ? 'translateX(0)' : p > 88 ? 'translateX(-100%)' : 'translateX(-50%)'

  return (
    <div className="mt-4 select-none">
      {/* Row heights are derived from MARK_OVERHANG, not eyeballed. The marker
          deliberately overshoots the track so it reads as "you are here"
          against the ticks — which means it reaches into the label rows, and
          the first version let it draw straight through the price. Each label
          now starts 3px clear of that overhang, and the price itself wears a
          solid chip, so even a mark that did reach it would pass behind. */}
      <div className="relative" style={{ height: PRICE_ROW }}>
        <span
          style={{ left: `${nowPos}%`, transform: anchor(nowPos), bottom: MARK_OVERHANG + 3 }}
          title={`Last traded ${money(last)}`}
          className="absolute whitespace-nowrap rounded-[3px] bg-ink px-1.5 py-[3px] text-[11px] font-bold leading-none tabular-nums text-page"
        >
          {money(last)}
        </span>
      </div>

      <div className="relative" style={{ height: TRACK }}>
        <div className="absolute inset-0 rounded-full bg-edge" />
        <div
          className={`absolute inset-y-0 rounded-full ${fill}`}
          style={{
            left: `${Math.min(nowPos, nearPos)}%`,
            width: `${Math.abs(nearPos - nowPos)}%`,
          }}
        />
        {levels.map((l, i) => (
          <span
            key={i}
            title={`${l.label} ${money(l.value)}`}
            style={{ left: `${pos(l.value)}%`, top: -TICK_OVERHANG, height: TRACK + TICK_OVERHANG * 2 }}
            // The 2px surface ring is what keeps a tick readable where it sits
            // on top of the fill — see the mark spec; a stroke would add ink
            // that isn't data.
            className={`absolute w-[3px] -translate-x-1/2 rounded-full shadow-[0_0_0_2px_var(--color-surface)] ${
              l.value > last ? 'bg-up' : 'bg-down'
            }`}
          />
        ))}
        <span
          title={`Last traded ${money(last)}`}
          style={{ left: `${nowPos}%`, top: -MARK_OVERHANG, height: TRACK + MARK_OVERHANG * 2 }}
          className="absolute w-[3px] -translate-x-1/2 rounded-full bg-ink shadow-[0_0_0_2px_var(--color-surface)]"
        />
      </div>

      <div className="relative" style={{ height: LEVEL_ROW }}>
        <span
          style={{ left: `${nearPos}%`, transform: anchor(nearPos), top: MARK_OVERHANG + 3 }}
          className="absolute whitespace-nowrap text-[11px] font-semibold leading-none tabular-nums text-ink-2"
        >
          <span aria-hidden className={dist > 0 ? 'text-up' : 'text-down'}>
            {dist > 0 ? '▲' : '▼'}
          </span>{' '}
          {money(nearest.value)}
          <span className="ml-1 font-normal text-ink-muted">{signed(dist)}</span>
        </span>
      </div>
    </div>
  )
}

/** Chart fetches candles only once this component mounts (card expanded). */
function ExpandedChart({ code, levels }: { code: string; levels: AlertLevel[] }) {
  const candles = usePolling(() => getCandles(code, 183), 600_000, [code])
  return (
    // fills the opened card's height beside the levels (the grid row stretches it)
    <div className="mt-3 flex min-w-0 flex-col border-t border-hairline pt-3 md:mt-0 md:border-l md:border-t-0 md:pl-5 md:pt-0">
      <AlertLevelsChart
        candles={candles.data}
        levels={levels}
        loading={candles.data === null && !candles.error}
        className="min-h-44 flex-1"
      />
      {candles.error && <ErrorNote onRetry={candles.refresh} className="mt-1">Chart: {candles.error}</ErrorNote>}
    </div>
  )
}

type StockEntry = {
  code: string
  name: string | null
  items: Alert[]
  last: number | null
  nearest: number | null
  band: BandKey
}

function StockAlertCard({
  entry,
  account,
  delay,
  showFreq,
  fresh,
  onEdit,
  onChange,
}: {
  entry: StockEntry
  account: Account
  delay: number
  /** False when every alert on the page shares one frequency — see AlertsPage. */
  showFreq: boolean
  /** Keys of rows the user just added or edited, flashed so they're findable. */
  fresh: Set<string>
  onEdit: (draft: AlertDraft) => void
  /** Reports a write moomoo accepted; the page applies it in place. */
  onChange: (change: AlertChange) => void
}) {
  /* Watching (3-10% away) opens its chart by default.
   *
   * It's the band where the level is worth looking at but the number alone
   * doesn't tell you whether price is walking towards it or away. Imminent and
   * Close stay collapsed on purpose: there the ladder already answers it, and
   * they sit at the top of the page where a stack of expanded charts would
   * push everything else under the fold. Each chart costs one candles fetch on
   * mount (cached per stock, ten-minute poll). */
  const [open, setOpen] = useState(entry.band === 'watching')
  // Which row is mid-write, and what it is doing — the row says so in words
  // ("Deleting…") rather than just greying a button, because the write goes
  // to moomoo and takes a beat, and a silent pause reads as a missed tap.
  const [busy, setBusy] = useState<{ key: string; what: string } | null>(null)
  const canWrite = useCanWrite()
  const confirm = useConfirm()
  const { tagsFor } = useTickerTags()
  const { code, name, items, last, band } = entry

  const levels = useMemo<AlertLevel[]>(
    () =>
      items
        .filter((a) => a.value != null)
        .map((a) => ({ value: a.value as number, kind: describeType(a.reminder_type).kind })),
    [items],
  )
  const ladder = useMemo(
    () =>
      items
        .filter((a) => a.value != null)
        .map((a) => {
          const d = describeType(a.reminder_type)
          return { value: a.value as number, kind: d.kind, label: d.text }
        }),
    [items],
  )

  const hot = band === 'imminent'
  return (
    <section
      id={`alert-${code}`}
      style={{ animationDelay: `${delay}ms` }}
      className={`sa-rise sa-lift rounded-xl border bg-surface p-3 hover:border-edge ${
        hot ? 'sa-leader border-warn/40' : 'border-hairline'
      } ${open ? 'col-span-full md:grid md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] md:gap-x-5' : ''}`}
    >
      {/* opened: the levels on the left, their chart on the right (full row) */}
      <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <TickerLink
              code={code}
              account={account}
              className="truncate text-sm font-semibold text-ink"
            >
              {displayCode(code)}
            </TickerLink>
            {/* The bell is suppressed: on this page every row has one. */}
            <TickerTags tags={tagsFor(code)} showAlert={false} />
          </div>
          {name && <p className="truncate text-xs text-ink-muted">{name}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums text-ink">{money(last)}</p>
          <div className="mt-1 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              title={open ? 'Hide the chart' : 'Show candles with these levels drawn on'}
              className={`${BTN} ${BTN_TONE.quiet}`}
            >
              {open ? 'Hide Chart' : 'Show Chart'}
            </button>
            <button
              type="button"
              onClick={() => onEdit({ code, name, last })}
              disabled={!canWrite}
              title={canWrite ? `Add another alert on ${displayCode(code)}` : CANNOT_WRITE_HINT}
              className={`${BTN} ${BTN_TONE.accent}`}
            >
              + Add
            </button>
          </div>
        </div>
      </div>

      {last != null && ladder.length > 0 && <PriceLadder levels={ladder} last={last} band={band} />}

      <ul className="mt-2 divide-y divide-hairline text-sm">
        {items.map((a, i) => {
          const d = describeType(a.reminder_type)
          const dist = distancePct(a)
          const b = bandOf(dist)
          const meta = BAND_OF.get(b)!
          const rowBusy = busy != null && busy.key === a.key
          return (
            <li
              key={a.key ?? i}
              aria-busy={rowBusy}
              className={`-mx-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1.5 py-1.5 transition-opacity ${
                rowBusy ? 'opacity-60' : ''
              } ${a.key && fresh.has(a.key) ? 'ui-flash' : ''}`}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${d.kind === 'up' ? 'bg-up' : 'bg-down'}`}
                title={d.kind === 'up' ? 'Fires on the way up' : 'Fires on the way down'}
              />
              <span className="text-ink-2">{d.text}</span>
              <span className="font-semibold tabular-nums text-ink">{money(a.value)}</span>
              {dist != null ? (
                <span
                  className={`ml-auto shrink-0 tabular-nums text-xs font-semibold ${meta.text}`}
                >
                  {signed(dist)}
                </span>
              ) : (
                <span className="ml-auto shrink-0 text-xs text-ink-muted">no quote</span>
              )}
              {showFreq && a.freq && (
                <span className="rounded border border-edge px-1 py-px text-[10px] uppercase text-ink-muted">
                  {a.freq.replace(/_/g, ' ')}
                </span>
              )}
              {a.enabled === false && a.fired_at ? (
                <span
                  title={firedTitle(a)}
                  className="rounded border border-warn/40 px-1 py-px text-[10px] font-semibold uppercase text-warn"
                >
                  fired {firedAgo(a.fired_at)}
                </span>
              ) : a.enabled === false ? (
                <span className="rounded border border-edge px-1 py-px text-[10px] uppercase text-ink-muted">
                  off
                </span>
              ) : null}
              {/* How old this alert is. A level you set last week and one you
                  set fourteen months ago are different claims about the same
                  price — the old one was written against a chart that has since
                  moved on, and this is the page where you'd retire it. The date
                  is decoded from moomoo's own id (it returns no created-at), so
                  the tooltip says where it came from and the label is simply
                  absent when the key can't be read. */}
              {ago(a.created_at) && (
                <span
                  title={`Set ${new Date(a.created_at as string).toLocaleString()} — read from moomoo's alert id, which has no separate created-at field`}
                  className="shrink-0 text-[10px] text-ink-muted"
                >
                  set {ago(a.created_at)}
                </span>
              )}
              {a.note && (
                <span className="w-full truncate text-xs text-ink-muted" title={a.note}>
                  {a.note}
                </span>
              )}
              {/* Row actions. Disabled rather than hidden when the server is
                  out of reach: a control that vanishes reads as a missing
                  feature, one that greys out reads as "not right now". */}
              {a.key && (
                <span className="flex w-full items-center justify-end gap-1 pt-0.5">
                  {rowBusy && (
                    <span
                      role="status"
                      className="mr-auto inline-flex items-center gap-1 text-[11px] text-ink-muted"
                    >
                      <Spinner /> {busy?.what}…
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!canWrite || rowBusy}
                    title={
                      canWrite ? (a.enabled === false ? 'Re-arm' : 'Pause') : CANNOT_WRITE_HINT
                    }
                    onClick={async () => {
                      const enabled = a.enabled === false
                      setBusy({ key: a.key as string, what: enabled ? 'Re-arming' : 'Pausing' })
                      try {
                        await updateAlert(a.key as string, code, { enabled })
                        onChange({ kind: 'patched', alert: a, patch: { enabled } })
                      } catch (e) {
                        pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
                      } finally {
                        setBusy(null)
                      }
                    }}
                    className={`${BTN} ${BTN_TONE.quiet}`}
                  >
                    {a.enabled === false ? '▶ Re-arm' : '⏸ Pause'}
                  </button>
                  <button
                    type="button"
                    disabled={!canWrite || rowBusy}
                    title={canWrite ? 'Edit' : CANNOT_WRITE_HINT}
                    onClick={() => onEdit({ code, name, last, existing: a })}
                    className={`${BTN} ${BTN_TONE.quiet}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={!canWrite || rowBusy}
                    title={canWrite ? 'Delete' : CANNOT_WRITE_HINT}
                    onClick={async () => {
                      const ok = await confirm({
                        title: 'Delete this alert?',
                        message: `${displayCode(code)} ${d.text} ${money(a.value)} will be removed from moomoo.`,
                        confirmLabel: 'Delete',
                        tone: 'danger',
                      })
                      if (!ok) return
                      setBusy({ key: a.key as string, what: 'Deleting' })
                      try {
                        await deleteAlert(a.key as string, code)
                        onChange({ kind: 'removed', alert: a })
                      } catch (e) {
                        pushToast(e instanceof Error ? e.message : String(e), { tone: 'error' })
                      } finally {
                        setBusy(null)
                      }
                    }}
                    className={`${BTN} ${BTN_TONE.danger}`}
                  >
                    Delete
                  </button>
                </span>
              )}
            </li>
          )
        })}
      </ul>
      </div>

      {open && <ExpandedChart code={code} levels={levels} />}
    </section>
  )
}

type Sort = 'near' | 'ticker' | 'count'
const SORTS: [Sort, string][] = [
  ['near', 'Nearest first'],
  ['ticker', 'Ticker A–Z'],
  ['count', 'Most alerts'],
]

/** "12m ago" / "3h ago" / "2d ago" — fires are recent by nature, so this needs
 *  finer steps than the day-granular `ago` used for when an alert was set. */
function firedAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (mins < 60) return `${Math.max(1, mins)}m ago`
  const hrs = Math.round(mins / 60)
  return hrs < 24 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`
}

/** The honest fire time: the backend only knows it fired between the last
 *  check that still saw it armed and the check that saw it off. */
function firedTitle(a: Alert): string {
  const at = new Date(a.fired_at as string).toLocaleString()
  return a.fired_after
    ? `Fired between ${new Date(a.fired_after).toLocaleString()} and ${at} — moomoo gives no fire time, so the app notices when a one-time alert switches itself off`
    : `Noticed ${at} — moomoo gives no fire time, so the app notices when a one-time alert switches itself off`
}

const RECENT_FIRE_DAYS = 7
const RECENT_ADD_DAYS = 7
const RECENT_ADD_MAX = 10

/** Alerts set in the last week, newest first - from this page, a chart, or a
 *  source's level chip - with the note saying where each came from. */
function RecentlyAdded({ alerts, account }: { alerts: Alert[]; account: Account }) {
  const cutoff = Date.now() - RECENT_ADD_DAYS * 86_400_000
  const recent = alerts
    .filter((a) => a.created_at && new Date(a.created_at).getTime() >= cutoff)
    .sort((x, y) => (y.created_at as string).localeCompare(x.created_at as string))
  if (recent.length === 0) return null
  return (
    <section className="rounded-xl border border-hairline bg-surface p-3">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
        Recently Added
        <span className="font-normal normal-case">
          · last {RECENT_ADD_DAYS} days{recent.length > RECENT_ADD_MAX ? ` · newest ${RECENT_ADD_MAX} of ${recent.length}` : ''}
        </span>
      </h3>
      <ul className="divide-y divide-hairline text-sm">
        {recent.slice(0, RECENT_ADD_MAX).map((a) => {
          const d = describeType(a.reminder_type)
          return (
            <li key={a.key ?? `${a.code}-${a.value}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${d.kind === 'up' ? 'bg-up' : 'bg-down'}`} />
              <TickerLink code={a.code} account={account} className="font-semibold text-ink">
                {displayCode(a.code)}
              </TickerLink>
              <span className="text-ink-2">{d.text}</span>
              <span className="font-semibold tabular-nums text-ink">{money(a.value)}</span>
              {a.note && <span className="min-w-0 truncate text-xs text-ink-muted" title={a.note}>{a.note}</span>}
              <span
                title={`Set ${new Date(a.created_at as string).toLocaleString()}`}
                className="ml-auto shrink-0 text-xs font-semibold text-brand"
              >
                {a.enabled === false ? 'paused · ' : ''}added {firedAgo(a.created_at as string)}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Alerts that fired in the last week, newest first. Fired ONCE reminders are
 *  disabled, so the default Active view hides them — exactly the ones you'd
 *  want to see first after a busy session. */
function RecentlyTriggered({ alerts, account }: { alerts: Alert[]; account: Account }) {
  const cutoff = Date.now() - RECENT_FIRE_DAYS * 86_400_000
  const recent = alerts
    .filter((a) => a.fired_at && new Date(a.fired_at).getTime() >= cutoff)
    .sort((x, y) => (y.fired_at as string).localeCompare(x.fired_at as string))
  if (recent.length === 0) return null
  return (
    <section className="rounded-xl border border-hairline bg-surface p-3">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
        Recently Triggered <span className="font-normal normal-case">· last {RECENT_FIRE_DAYS} days · {recent.length}</span>
      </h3>
      <ul className="max-h-72 divide-y divide-hairline overflow-y-auto text-sm">
        {recent.map((a) => {
          const d = describeType(a.reminder_type)
          return (
            <li key={a.key ?? `${a.code}-${a.value}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${d.kind === 'up' ? 'bg-up' : 'bg-down'}`} />
              <TickerLink code={a.code} account={account} className="font-semibold text-ink">
                {displayCode(a.code)}
              </TickerLink>
              <span className="text-ink-2">{d.text}</span>
              <span className="font-semibold tabular-nums text-ink">{money(a.value)}</span>
              <span title={firedTitle(a)} className="ml-auto shrink-0 text-xs font-semibold text-warn">
                fired {firedAgo(a.fired_at as string)}
              </span>
              <button
                type="button"
                title="Open a paper order at this level"
                onClick={() =>
                  openTicket({
                    code: a.code,
                    side: d.kind === 'up' ? 'BUY' : 'SELL',
                    source: 'alert',
                    sourceRef: a.key,
                    limitPrice: a.value,
                    lastPrice: a.last_price,
                  })
                }
                className="shrink-0 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
              >
                Trade
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function AlertsPage({
  account,
  focusCode,
}: {
  account: Account
  /** '#/alerts/{code}': search for that stock, show its paused / triggered
   *  alerts too if it has no active one, and scroll to its card. */
  focusCode?: string
}) {
  const alerts = usePolling(getAlerts, 120_000)
  const loading = alerts.data === null && !alerts.error

  /* Writes land IN PLACE.
   *
   * Every add / edit / pause / delete used to bump a nonce into usePolling's
   * deps, which means "different data": the list went to null, every card
   * unmounted into skeletons, the reminder sweep ran (about four seconds — it
   * waits 3.2 s between markets), and then every card remounted and replayed
   * its entrance animation. Open charts closed and fetched again. One tap on
   * "+" looked like the page reloading.
   *
   * Now a write that moomoo has ACCEPTED is applied to the list straight away
   * as an overlay, and a quiet refresh runs behind it to pick up what only the
   * server knows (the live price, the canonical row). The overlay stays until a
   * refresh that STARTED after it succeeds — so a poll that was already in
   * flight when you tapped can't land afterwards and briefly undo your change.
   * Each overlay is idempotent, so applying it to data that already contains
   * the change is harmless.
   *
   * Not optimistic: nothing is shown until moomoo says yes. The write itself is
   * quick; the slow part was always the full reload. */
  type Overlay = { at: number; apply: (list: Alert[]) => Alert[] }
  const [overlays, setOverlays] = useState<Overlay[]>([])
  const [writes, setWrites] = useState(0)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [syncedAt, setSyncedAt] = useState<Date | null>(null)
  const refreshAlerts = alerts.refresh
  const timers = useRef<number[]>([])

  useEffect(() => {
    if (alerts.data) setSyncedAt(new Date())
  }, [alerts.data])
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])

  const reconcile = useCallback(async () => {
    const started = Date.now()
    setWrites((n) => n + 1)
    try {
      if (await refreshAlerts()) setOverlays((os) => os.filter((o) => o.at > started))
    } finally {
      setWrites((n) => n - 1)
    }
  }, [refreshAlerts])

  const flash = useCallback((key: string | null) => {
    if (!key) return
    setFresh((s) => new Set(s).add(key))
    timers.current.push(
      window.setTimeout(() => {
        setFresh((s) => {
          const next = new Set(s)
          next.delete(key)
          return next
        })
      }, 2600),
    )
  }, [])

  const applyChange = useCallback(
    (c: AlertChange) => {
      const key = c.alert.key
      const apply =
        c.kind === 'added'
          ? (l: Alert[]) => (l.some((x) => x.key === key) ? l : [...l, c.alert])
          : c.kind === 'removed'
            ? (l: Alert[]) => l.filter((x) => x.key !== key)
            : (l: Alert[]) => l.map((x) => (x.key === key ? { ...x, ...c.patch } : x))
      setOverlays((os) => [...os, { at: Date.now(), apply }])
      if (c.kind !== 'removed') flash(key)
      pushToast(describeChange(c), { tone: 'success' })
      void reconcile()
    },
    [flash, reconcile],
  )
  // Triggered ONCE reminders pile up as disabled — default to active ones.
  const [showAll, setShowAll] = useState(false)
  const [band, setBand] = useState<'all' | BandKey>('all')
  const [sort, setSort] = useState<Sort>('near')
  const [query, setQuery] = useState('')
  const [distantOpen, setDistantOpen] = useLocalState('alerts.distantOpen', false)
  const [draft, setDraft] = useState<AlertDraft | null>(null)
  const canWrite = useCanWrite()

  // Memoised, not `alerts.data ?? []` inline: a fresh [] every render would
  // change the identity every memo below depends on, so the whole page would
  // regroup and re-sort on each poll tick for nothing.
  const all = useMemo(
    () => overlays.reduce((list, o) => o.apply(list), alerts.data ?? []),
    [alerts.data, overlays],
  )
  const enabledCount = all.filter((a) => a.enabled).length

  // A deep link (Daily Review, Dashboard): once the list is in, filter to the
  // stock and land on its card. Once per link, so editing the search after it
  // isn't undone by the next poll.
  const focusedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!focusCode || alerts.data === null || focusedFor.current === focusCode) return
    focusedFor.current = focusCode
    const mine = alerts.data.filter((a) => a.code === focusCode)
    if (mine.length === 0) {
      pushToast(`No alerts on ${displayCode(focusCode)} any more.`)
      return
    }
    setQuery(displayCode(focusCode))
    setBand('all')
    if (!mine.some((a) => a.enabled)) setShowAll(true)
    return focusAnchor(`alert-${focusCode}`)
  }, [focusCode, alerts.data])

  /** One entry per stock, carrying its nearest alert — the sort key. */
  const stocks = useMemo<StockEntry[]>(() => {
    const q = query.trim().toLowerCase()
    const list = all.filter((a) => {
      if (!showAll && !a.enabled) return false
      if (!q) return true
      return (
        a.code.toLowerCase().includes(q) ||
        (a.name ?? '').toLowerCase().includes(q) ||
        (a.note ?? '').toLowerCase().includes(q)
      )
    })
    const map = new Map<string, Alert[]>()
    for (const a of list) map.set(a.code, [...(map.get(a.code) ?? []), a])

    return [...map.entries()].map(([code, items]) => {
      const dists = items.map(distancePct).filter((d): d is number => d != null)
      const nearest = dists.length
        ? dists.reduce((m, d) => (Math.abs(d) < Math.abs(m) ? d : m))
        : null
      // Nearest alert first inside the card, so the card's own top line is the
      // one the ladder is about to cross.
      const sorted = [...items].sort((x, y) => {
        const a = distancePct(x)
        const b = distancePct(y)
        if (a == null) return 1
        if (b == null) return -1
        return Math.abs(a) - Math.abs(b)
      })
      return {
        code,
        name: items.find((i) => i.name)?.name ?? null,
        items: sorted,
        last: items.find((i) => i.last_price != null)?.last_price ?? null,
        nearest,
        band: bandOf(nearest),
      }
    })
  }, [all, showAll, query])

  const counts = useMemo(() => {
    const c = new Map<BandKey, number>()
    for (const s of stocks) c.set(s.band, (c.get(s.band) ?? 0) + 1)
    return c
  }, [stocks])

  const bandOptions: FilterOption[] = [
    { value: 'all', label: 'All Distances', count: stocks.length },
    ...BANDS.filter((b) => (counts.get(b.key) ?? 0) > 0).map((b) => ({
      value: b.key,
      label: b.label,
      count: counts.get(b.key),
    })),
  ]

  const byBand = useMemo(() => {
    const cmp = (a: StockEntry, b: StockEntry) => {
      if (sort === 'ticker') return a.code.localeCompare(b.code)
      if (sort === 'count') return b.items.length - a.items.length || a.code.localeCompare(b.code)
      if (a.nearest == null) return 1
      if (b.nearest == null) return -1
      return Math.abs(a.nearest) - Math.abs(b.nearest)
    }
    return BANDS.filter((b) => band === 'all' || band === b.key)
      .map((b) => ({ meta: b, rows: stocks.filter((s) => s.band === b.key).sort(cmp) }))
      .filter((g) => g.rows.length > 0)
  }, [stocks, band, sort])

  // Headline figures, computed off the ENABLED set only — a paused reminder
  // sitting 0.2% away isn't about to do anything.
  const armed = all.filter((a) => a.enabled)
  const imminent = armed.filter((a) => bandOf(distancePct(a)) === 'imminent').length
  const nearestAlert = armed.reduce<{ a: Alert; d: number } | null>((best, a) => {
    const d = distancePct(a)
    if (d == null) return best
    return best == null || Math.abs(d) < Math.abs(best.d) ? { a, d } : best
  }, null)

  const shown = byBand.reduce((n, g) => n + g.rows.length, 0)
  // what the Active view hides that the search would find (fired ONCE alerts
  // turn themselves off), so an empty search can say where they went
  const hiddenMatches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return 0
    return all.filter(
      (a) =>
        !a.enabled &&
        (a.code.toLowerCase().includes(q) ||
          (a.name ?? '').toLowerCase().includes(q) ||
          (a.note ?? '').toLowerCase().includes(q)),
    ).length
  }, [all, query])
  const firedThisWeek = all.filter(
    (a) => a.fired_at && Date.now() - new Date(a.fired_at).getTime() < RECENT_FIRE_DAYS * 86_400_000,
  ).length
  const addedThisWeek = all.filter(
    (a) => a.created_at && Date.now() - new Date(a.created_at).getTime() < RECENT_ADD_DAYS * 86_400_000,
  ).length
  const hasRecent = firedThisWeek + addedThisWeek > 0

  /* Only label the frequency when there is a choice to label.
   *
   * Every reminder here is ONCE, so a badge on all 170 rows reads as texture
   * rather than information — it repeats the same word everywhere and steals
   * the line from the level and the distance, which don't. The moment one
   * EVERY_DAY or ALWAYS reminder exists the badge earns its space again and
   * appears on every row, so the distinction stays legible. */
  const showFreq = useMemo(() => new Set(all.map((a) => a.freq).filter(Boolean)).size > 1, [all])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="alerts" size="sm" />
          Alerts
        </h2>
        <div className="flex items-center gap-3">
          {/* What the page is doing with moomoo, in words. A write shows up in
              place at once; this line is where the follow-up refresh is
              visible, instead of the whole board blanking to say it. */}
          <span
            role="status"
            title="Alerts live in moomoo. This page re-reads them every 2 minutes, and right after any change you make here."
            className="inline-flex items-center gap-1.5 text-xs text-ink-muted"
          >
            {writes > 0 || alerts.refreshing ? (
              <>
                <Spinner /> Syncing with moomoo…
              </>
            ) : syncedAt ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden />
                <span className="hidden sm:inline">Synced with moomoo ·</span>
                {syncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </>
            ) : null}
          </span>
          <button
            type="button"
            onClick={() => setDraft({ code: '' })}
            disabled={!canWrite}
            title={canWrite ? 'Create a price alert' : CANNOT_WRITE_HINT}
            className="cursor-pointer rounded-lg border border-brand/50 bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            + New Alert
          </button>
        </div>
      </div>

      {/* Wide screens: the four counts as a 2x2 block on the left, what fired
       * (and what was just set) on the right; with no recent activity the
       * counts take the full row. Phones stack them. */}
      <div className={hasRecent ? 'grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : ''}>
        <div className={`grid grid-cols-2 gap-3 ${hasRecent ? 'lg:auto-rows-fr' : 'lg:grid-cols-4'}`}>
          <StatTile
            label="Armed"
            value={loading ? '—' : String(enabledCount)}
            hint={`across ${new Set(armed.map((a) => a.code)).size} stocks`}
            loading={loading}
            dense
          />
          <StatTile
            label="Imminent"
            value={loading ? '—' : String(imminent)}
            hint="within 1% of firing"
            info="How many armed alerts sit within 1% of their trigger price — the ones worth a look before the open."
            loading={loading}
            dense
          />
          <StatTile
            label="Nearest"
            value={
              nearestAlert ? `${displayCode(nearestAlert.a.code)} ${signed(nearestAlert.d)}` : '—'
            }
            tone={nearestAlert ? (nearestAlert.d > 0 ? 'up' : 'down') : undefined}
            hint={
              nearestAlert
                ? `${describeType(nearestAlert.a.reminder_type).text} ${money(nearestAlert.a.value)}`
                : 'nothing quoted yet'
            }
            loading={loading}
            dense
          />
          <StatTile
            label="Paused"
            value={loading ? '—' : String(all.length - enabledCount)}
            hint={
              firedThisWeek > 0
                ? `${firedThisWeek} fired in the last ${RECENT_FIRE_DAYS} days`
                : 'triggered once, or switched off'
            }
            loading={loading}
            dense
          />
        </div>
        {hasRecent && (
          <div className="flex min-w-0 flex-col gap-3">
            <RecentlyTriggered alerts={all} account={account} />
            <RecentlyAdded alerts={all} account={account} />
          </div>
        )}
      </div>

      {alerts.error && <ErrorNote onRetry={alerts.refresh}>{alerts.error}</ErrorNote>}

      <AlertSuggestions
        account={account}
        onAdded={(alert) => applyChange({ kind: 'added', alert })}
      />

      <AlertEditor draft={draft} onClose={() => setDraft(null)} onSaved={applyChange} />

      {!loading && all.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ticker, name or note…"
            className="w-full rounded-lg border border-hairline bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted sm:w-56"
          />
          {/* Phone: Distance + Sort share a row, Active / All gets its own. */}
          <div className="min-w-0 basis-[calc(50%-0.25rem)] sm:basis-auto sm:flex-1">
            <FilterPills
              options={bandOptions}
              value={band}
              onChange={(v) => setBand(v as 'all' | BandKey)}
              label="Distance"
              phoneLabel={false}
            />
          </div>
          <span className="min-w-0 basis-[calc(50%-0.25rem)] sm:basis-auto">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              aria-label="Sort"
              className="h-9 w-full rounded-lg border border-hairline bg-surface pl-3 text-sm text-ink-2 sm:h-auto sm:py-1.5 sm:text-xs"
            >
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </span>
          <div className="grid w-full grid-cols-2 rounded-full border border-hairline bg-surface p-0.5 text-xs sm:inline-flex sm:w-auto">
            {(
              [
                [false, `Active (${enabledCount})`],
                [true, `All (${all.length})`],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={showAll === v}
                onClick={() => setShowAll(v)}
                className={`cursor-pointer rounded-full px-2 py-1 font-semibold sm:py-0.5 ${
                  showAll === v ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonBar key={i} className="h-40 w-full" />
          ))}
        </div>
      )}

      {!loading && shown === 0 && !alerts.error && (
        <p className="rounded-xl border border-hairline bg-surface p-8 text-center text-sm text-ink-muted">
          {all.length === 0
            ? 'No price alerts found. Set price reminders in the moomoo app and they will show up here.'
            : query && !showAll && hiddenMatches > 0
              ? `No active alerts match “${query.trim()}”. ${hiddenMatches} triggered or paused ${hiddenMatches === 1 ? 'one does' : 'ones do'}.`
              : query || band !== 'all'
                ? 'Nothing matches that filter.'
                : 'No active alerts. Switch to All to see triggered and paused ones too.'}
          {query && !showAll && hiddenMatches > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="ml-2 cursor-pointer font-semibold text-brand hover:underline"
            >
              Show All
            </button>
          )}
        </p>
      )}

      {byBand.map((group, gi) => {
        // Distant (10%+ away) is the least urgent band: folded to its header
        // unless you open it (remembered), filter to it or search.
        const foldable = group.meta.key === 'distant'
        const folded = foldable && !distantOpen && band !== 'distant' && !query
        return (
        <section key={group.meta.key} className="space-y-3">
          <div className="flex items-center gap-2.5">
            <span className={`h-2 w-2 rounded-full ${group.meta.dot}`} />
            <h3 className={`text-sm font-semibold ${group.meta.text}`}>{group.meta.label}</h3>
            <span className="text-xs text-ink-muted">
              {group.meta.range} · {group.rows.length}
            </span>
            <span className="h-px flex-1 bg-hairline" />
            {foldable && band !== 'distant' && !query && (
              <button
                type="button"
                onClick={() => setDistantOpen((v) => !v)}
                aria-expanded={!folded}
                className="group flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
              >
                {folded ? `${group.rows.length} alerts` : ''}
                <ExpandIcon open={!folded} size="sm" />
              </button>
            )}
          </div>
          {folded ? (
            <p className="text-xs text-ink-muted">
              {group.rows.slice(0, 8).map((e) => displayCode(e.code)).join(' · ')}
              {group.rows.length > 8 ? ` · +${group.rows.length - 8}` : ''}
            </p>
          ) : (
          <div className="grid grid-flow-row-dense grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {group.rows.map((entry, i) => (
              <StockAlertCard
                key={entry.code}
                entry={entry}
                account={account}
                delay={Math.min(gi * 60 + i * 40, 400)}
                showFreq={showFreq}
                fresh={fresh}
                onEdit={setDraft}
                onChange={applyChange}
              />
            ))}
          </div>
          )}
        </section>
        )
      })}

      {!loading && shown > 0 && (
        <Hint>
          Bands are how far the live price is from each trigger. The bar on a card shows every level
          on one axis with the last trade marked, so you can see whether a price is hemmed in or
          miles from either side. Tap a ticker for the quick view, or Chart for candles with the
          levels drawn on — fetched once per stock and cached permanently.
        </Hint>
      )}
    </div>
  )
}
