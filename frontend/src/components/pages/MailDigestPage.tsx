import { useEffect, useMemo, useState } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { deleteMailBrief, getMailBriefs } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { useCardOpen } from '../../hooks/useCardOpen'
import { displayCode } from '../../lib/format'
import { isFreshDate } from '../../lib/freshness'
import type { Account, MailBrief, MailBriefCategory } from '../../types'
import { FreshBadge } from '../ui/FreshBadge'
import { renderSummary } from '../insight/summaryRender'
import { CopyPrompt } from '../insight/summaryRender'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { ReadMoreButton } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const CATEGORY_META: Record<MailBriefCategory, { label: string; dot: string; text: string }> = {
  promo: { label: 'Webinar / Offer', dot: 'bg-ink-muted', text: 'text-ink-muted' },
  story: { label: 'Story', dot: 'bg-warn', text: 'text-warn' },
  strategy: { label: 'Strategy', dot: 'bg-up', text: 'text-up' },
  stock_update: { label: 'Stock update', dot: 'bg-[#60a5fa]', text: 'text-[#60a5fa]' },
  news: { label: 'Market news', dot: 'bg-ink-2', text: 'text-ink-2' },
}

const today0 = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/** A Gmail label like "Trading/Simply Wall St" → "Simply Wall St" (drop the
 *  parent folder — the user only wants the leaf source name). */
function shortLabel(label: string | null | undefined): string {
  if (!label) return ''
  const parts = label.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? label
}

function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00`)
  return isNaN(d.getTime())
    ? day
    : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

/** Whole days from today to `iso` (YYYY-MM-DD or ISO). Positive = future. */
function daysUntil(iso: string): number | null {
  const d = new Date(iso.length <= 10 ? `${iso}T23:59:59` : iso)
  if (isNaN(d.getTime())) return null
  return Math.ceil((d.getTime() - today0().getTime()) / 86_400_000)
}

/** "today" / "tomorrow" / "in 5 days" — future only (past returns null). */
function countdown(iso: string): { label: string; days: number } | null {
  const days = daysUntil(iso)
  if (days == null || days < 0) return null
  if (days === 0) return { label: 'today', days }
  if (days === 1) return { label: 'tomorrow', days }
  return { label: `in ${days} days`, days }
}

// ---- webinar / offer event (one card per event_key, deduped across days) ----

interface EventGroup {
  key: string
  items: MailBrief[] // newest first
  latest: MailBrief
  headline: string
  offerKind: 'free' | 'paid' | 'discount' | null
  price: string | null
  link: string | null
  webinarAt: string | null
  expiresAt: string | null
  dated: boolean // carries a webinar/expiry date at all
  live: boolean // has a date still in the future
}

function buildGroup(key: string, items: MailBrief[]): EventGroup {
  const sorted = [...items].sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
  const latest = sorted[0]
  // Prefer the most specific value present anywhere in the thread group.
  const pick = <K extends keyof MailBrief>(k: K) =>
    sorted.map((b) => b[k]).find((v) => v != null && v !== '') ?? null
  const webinarAt = (pick('webinar_at') as string | null) ?? null
  const expiresAt = (pick('expires_at') as string | null) ?? null
  const dated = !!(webinarAt || expiresAt)
  const wDays = webinarAt ? daysUntil(webinarAt) : null
  const eDays = expiresAt ? daysUntil(expiresAt) : null
  const live =
    (wDays != null && wDays >= 0) ||
    (eDays != null && eDays >= 0) ||
    sorted.some((b) => b.webinar_status === 'upcoming')
  return {
    key,
    items: sorted,
    latest,
    headline: (pick('headline') as string) ?? latest.headline,
    offerKind: (pick('offer_kind') as EventGroup['offerKind']) ?? null,
    price: pick('price') as string | null,
    link: pick('link') as string | null,
    webinarAt,
    expiresAt,
    dated,
    live,
  }
}

function OfferBadge({ kind, price }: { kind: EventGroup['offerKind']; price: string | null }) {
  if (kind === 'free')
    return (
      <span className="rounded-md bg-up px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-page shadow-sm">
        Free
      </span>
    )
  if (kind === 'discount')
    return (
      <span className="rounded-md bg-warn px-2 py-0.5 text-[11px] font-black uppercase text-page shadow-sm">
        {price ?? 'Discount'}
      </span>
    )
  if (kind === 'paid')
    return (
      <span className="rounded-md border border-edge px-2 py-0.5 text-[11px] font-bold uppercase text-ink-2">
        {price ?? 'Paid'}
      </span>
    )
  return null
}

/** A webinar / offer, styled as a tear-off ticket: coloured stub on the left,
 *  a days-left countdown, a Register link, and an expandable email history. */
function EventCard({ g, onDelete }: { g: EventGroup; onDelete: (b: MailBrief) => void }) {
  const canWrite = useCanWrite()
  const [open, setOpen] = useCardOpen(`mail.event.open.${g.key}`, false)
  const when = g.webinarAt ? countdown(g.webinarAt) : null
  const exp = g.expiresAt ? countdown(g.expiresAt) : null
  const expiringSoon = exp && exp.days <= 3
  // The most urgent future date drives the stub colour.
  const stub = expiringSoon
    ? 'bg-down'
    : g.offerKind === 'free'
      ? 'bg-up'
      : g.offerKind === 'discount'
        ? 'bg-warn'
        : 'bg-[#f59e0b]'

  return (
    <div className="group relative flex overflow-hidden rounded-xl border border-hairline bg-surface/70 shadow-sm transition hover:border-edge hover:shadow-md">
      {/* ticket stub */}
      <div className={`w-1.5 shrink-0 ${stub}`} />
      <div className="min-w-0 flex-1 p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isFreshDate(g.items[0]?.received_at, 0) && (
            <FreshBadge kind="new" title={`Received today (${g.items[0]?.received_at})`} />
          )}
          <OfferBadge kind={g.offerKind} price={g.price} />
          {when && (
            <span className="rounded-md border border-up/40 bg-up/10 px-2 py-0.5 text-[11px] font-bold uppercase text-up">
              🗓 starts {when.label}
            </span>
          )}
          {exp && (
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase ${
                expiringSoon ? 'border-down/50 bg-down/10 text-down' : 'border-warn/40 bg-warn/10 text-warn'
              }`}
            >
              ⏳ {exp.days === 0 ? 'last day' : `${exp.days} ${exp.days === 1 ? 'day' : 'days'} left`}
            </span>
          )}
        </div>

        <p className="mt-2 text-sm font-bold leading-snug text-ink">
          {g.link ? (
            <a href={g.link} target="_blank" rel="noopener noreferrer" className="hover:text-warn hover:underline">
              {g.headline}
            </a>
          ) : (
            g.headline
          )}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-muted">
          <span className="font-semibold text-ink-2">{g.latest.sender ?? shortLabel(g.latest.label)}</span>
          {g.link ? (
            // A real registration / offer URL was found in the email → primary CTA,
            // worded for what it is (a dated webinar vs a standing offer).
            <a
              href={g.link}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-warn/50 bg-warn/10 px-2 py-0.5 font-bold text-warn hover:bg-warn/20"
            >
              {g.webinarAt ? 'Register →' : 'View offer →'}
            </a>
          ) : (
            // No link was extracted — not a different kind of item, just no URL in
            // the mail. Say so, and fall back to opening the source email itself.
            <span className="rounded-md border border-hairline px-2 py-0.5 font-semibold text-ink-muted">
              no link in email
            </span>
          )}
          {/* Always reachable: jump to the actual Gmail thread this ticket came from. */}
          <GoLink
            href={`https://mail.google.com/mail/u/0/#all/${g.latest.gmail_thread_id}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Open the source email in Gmail"
            external
          >
            ✉ Open Email
          </GoLink>
          {g.items.length > 1 && (
            <ReadMoreButton open={open} onToggle={() => setOpen((v) => !v)} label={`Seen in ${g.items.length} Emails`} lessLabel="Hide History" />
          )}
        </div>

        {open && (
          <ul className="mt-2.5 space-y-1 border-t border-hairline pt-2">
            {g.items.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="min-w-0 flex-1 truncate text-ink-2">
                  <span className="text-ink-muted">{dayLabel(b.received_at)} · </span>
                  {b.subject ?? b.headline}
                </span>
                <button
                  type="button"
                  onClick={() => onDelete(b)}
                  disabled={!canWrite}
                  title={canWrite ? 'Delete this email' : CANNOT_WRITE_HINT}
                  className="shrink-0 cursor-pointer rounded border border-edge px-1 text-[10px] text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {g.latest.summary && open && (
          <div className="mt-2 text-[12.5px] text-ink-2">{renderSummary(g.latest.summary, 'paper')}</div>
        )}
      </div>
    </div>
  )
}

/** A story / strategy / stock-update / news card — the substantive content. */
function BriefCard({ b, account, onChanged }: { b: MailBrief; account: Account; onChanged: () => void }) {
  const meta = CATEGORY_META[b.category]
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  return (
    <div className="flex break-inside-avoid flex-col rounded-lg border border-hairline bg-surface/60 p-3 shadow-sm transition hover:border-edge">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
          <span className={meta.text}>{meta.label}</span>
          <span className="truncate text-ink-muted">· {shortLabel(b.label)}</span>
        </div>
        <button
          type="button"
          onClick={async () => {
            if (!(await confirm({ title: 'Delete this item?', confirmLabel: 'Delete', tone: 'danger' }))) return
            void deleteMailBrief(b.id).then(onChanged)
          }}
          disabled={!canWrite}
          title={canWrite ? 'Delete' : CANNOT_WRITE_HINT}
          className="shrink-0 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
        >
          ✕
        </button>
      </div>
      <p className="mt-1 text-[13px] font-semibold leading-snug text-ink">
        {b.link ? (
          <a href={b.link} target="_blank" rel="noopener noreferrer" className="hover:underline">
            {b.headline}
          </a>
        ) : (
          b.headline
        )}
      </p>
      {b.summary && <div className="mt-1 text-[12.5px]">{renderSummary(b.summary, account)}</div>}
      {b.tickers.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {b.tickers.map((t) => (
            <TickerLink
              key={t}
              code={t}
              account={account}
              className="rounded border border-hairline px-1.5 py-0.5 text-[11px] font-bold"
            >
              {displayCode(t)}
            </TickerLink>
          ))}
        </div>
      )}
      <p className="mt-1.5 text-[10.5px] text-ink-muted">{dayLabel(b.received_at)}</p>
    </div>
  )
}

/** Mail Digest — a categorized, one-shot read of daily trading/investing Gmail
 *  labels, dressed as a warm "mailroom" board so it reads apart from the rest of
 *  the dark trading desk. Webinars & offers sit up top as tear-off tickets,
 *  DEDUPED by event_key (the same webinar emailed daily collapses to one ticket
 *  showing free/paid and days-left); already-expired offers drop off entirely.
 *  Substantive reads sit below in a day-by-day timeline. Ingestion is manual,
 *  on request — no scheduler. */
export function MailDigestPage({ account }: { account: Account }) {
  const [briefs, setBriefs] = useState<MailBrief[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const confirm = useConfirm()

  const load = async () => {
    try {
      setBriefs(await getMailBriefs())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBriefs([])
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const remove = async (b: MailBrief) => {
    if (!(await confirm({ title: 'Delete this email from the digest?', confirmLabel: 'Delete', tone: 'danger' })))
      return
    void deleteMailBrief(b.id).then(load)
  }

  // Webinars & offers → grouped by event_key (fallback: own id). Anything with a
  // known date that has already passed is dropped; the rest sort soonest-first.
  const events = useMemo(() => {
    const promos = (briefs ?? []).filter((b) => b.category === 'promo')
    const m = new Map<string, MailBrief[]>()
    for (const b of promos) {
      const key = b.event_key || `solo-${b.id}`
      if (!m.has(key)) m.set(key, [])
      m.get(key)!.push(b)
    }
    const groups = [...m.entries()]
      .map(([k, items]) => buildGroup(k, items))
      // Hide expired: has a date and it's in the past. Undated evergreen offers stay.
      .filter((g) => g.live || !g.dated)
    return groups.sort((a, b) => {
      // soonest deadline first among the dated ones; undated fall to the back
      const ad = a.expiresAt ?? a.webinarAt
      const bd = b.expiresAt ?? b.webinarAt
      if (ad && bd) return (daysUntil(ad) ?? 0) - (daysUntil(bd) ?? 0)
      if (ad) return -1
      if (bd) return 1
      return a.latest.received_at < b.latest.received_at ? 1 : -1
    })
  }, [briefs])

  // Substantive content → day-by-day timeline.
  const days = useMemo(() => {
    const rest = (briefs ?? []).filter((b) => b.category !== 'promo')
    const m = new Map<string, MailBrief[]>()
    for (const b of rest) {
      if (!m.has(b.received_at)) m.set(b.received_at, [])
      m.get(b.received_at)!.push(b)
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [briefs])
  // The 5 latest days open; older days behind Show More.
  const mailDays = useShowMore(days, 5)

  const loading = briefs === null
  const hiddenExpired = useMemo(() => {
    const promos = (briefs ?? []).filter((b) => b.category === 'promo')
    const keys = new Set(promos.map((b) => b.event_key || `solo-${b.id}`))
    return keys.size - events.length
  }, [briefs, events])

  return (
    <div className="space-y-4">
      {/* ── Masthead ─────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <PageIcon name="mail" size="sm" />
            Mail Digest
          </h2>
          <p className="mt-1 text-[13px] text-ink-muted">Trading &amp; investing inbox digest</p>
        </div>
        {/* Desktop-only prompt chrome (see CopyPrompt). */}
        <div className="hidden flex-wrap items-center gap-2 text-xs text-ink-2 sm:flex">
          <span className="hidden sm:inline text-ink-muted">Pull the latest — ask in chat:</span>
          <code className="rounded bg-page/70 px-1.5 py-0.5 font-semibold text-ink ring-1 ring-warn/20">
            check my trading emails
          </code>
          <CopyPrompt text="check my trading emails" label="📋 Copy" />
        </div>
      </header>
      {/* A warm, paper-toned board that deliberately breaks from the flat dark desk
          used everywhere else — this page is "the mailroom". */}
      <div
        className="-mx-1 rounded-2xl border border-warn/15 p-4 sm:p-6"
        style={{
          background:
            'radial-gradient(130% 80% at 0% 0%, rgba(245,158,11,0.10), transparent 55%),' +
            'radial-gradient(120% 70% at 100% 0%, rgba(96,165,250,0.06), transparent 55%),' +
            'linear-gradient(180deg, #16130d, #100f0c 60%)',
        }}
      >
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}

        {loading ? (
          <div className="mt-5">
            <SkeletonBar className="h-40 w-full" />
          </div>
        ) : (briefs ?? []).length === 0 ? (
          <p className="mt-5 rounded-xl border border-warn/20 bg-page/40 px-4 py-10 text-center text-sm text-ink-muted">
            The mailroom is empty. Ask me to <b className="text-ink-2">check your trading emails</b> — live
            webinars &amp; offers pin to the top as tickets (deduped, with free/paid and days-left), and the
            rest is filed by day. Expired offers drop off on their own.
          </p>
        ) : (
          <div className="mt-5 space-y-6">
            {/* ── Webinars & Offers board ─────────────────────────── */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink">🎟 Live Webinars &amp; Offers</h2>
                <span className="text-[11px] text-ink-muted">
                  {events.length > 0
                    ? `${events.length} on the board`
                    : 'nothing live right now'}
                  {hiddenExpired > 0 && ` · ${hiddenExpired} expired hidden`}
                </span>
              </div>
              {events.length > 0 ? (
                <div className="grid gap-2.5 lg:grid-cols-2">
                  {events.map((g) => (
                    <EventCard key={g.key} g={g} onDelete={remove} />
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-warn/20 bg-page/30 px-3 py-4 text-xs text-ink-muted">
                  No live offers — every webinar/sale on file has already passed its date.
                </p>
              )}
            </section>

            {/* ── Content timeline ────────────────────────────────── */}
            {days.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink">🗞 Reads by Day</h2>
                {mailDays.shown.map(([day, items]) => (
                  <div key={day} className="space-y-2">
                    <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-widest text-ink-muted">
                      <span className="h-px flex-1 bg-hairline" />
                      {dayLabel(day)}
                      <span className="h-px flex-[5] bg-hairline" />
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {items.map((b) => (
                        <BriefCard key={b.id} b={b} account={account} onChanged={load} />
                      ))}
                    </div>
                  </div>
                ))}
                <ShowMoreButton
                  extra={mailDays.extra}
                  open={mailDays.open}
                  onToggle={mailDays.toggle}
                  noun="days"
                  detail={`back to ${dayLabel(days[days.length - 1][0])}`}
                />
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
