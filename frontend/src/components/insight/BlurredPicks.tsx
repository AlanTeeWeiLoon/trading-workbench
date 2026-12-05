import { useEffect, useRef, useState } from 'react'
import {
  addTraderPick,
  addTraderPickImages,
  addTraderStory,
  dropTraderPick,
  getTraderPicks,
  refreshTraderEvidence,
  revealTraderPick,
} from '../../api/client'
import { useLocalState } from '../../hooks/usePersistentState'
import { usePolling } from '../../hooks/usePolling'
import { displayCode } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { Account, DecodeCandidate, StoryCandidate, StoryEvidence, StoryUploadResult, TraderPick } from '../../types'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { ShowMoreButton } from '../ui/ShowMore'
import { STORY_EVENT } from './StoryLog'

/* Mentor's blurred new positions and which stock each one most likely is. Log what
 * the story shows (shares, cost, the price on screen, the date); the backend runs
 * one moomoo screen (no history quota) and ranks the candidates against his
 * measured pattern. A clear leader becomes a Suggested Setup with his own numbers
 * (stop ~5% under cost, first target ~+11%). When he reveals it, mark the ticker:
 * the decoder's hit rate is measured from those. */

const CHECK_LABEL: Record<string, string> = {
  price_match: 'Story Price',
  traded_cost: 'Traded At Cost',
  ema30_zone: 'EMA30 Zone',
  near_ema20: 'Near EMA20',
  volatile: 'Volatile',
  up_today: 'Up Today',
  sweet_spot: 'Below High',
  his_sector: 'His Sector',
}
const CHECK_TIP: Record<string, string> = {
  price_match: 'How close it trades to the price his story showed (looser the older the story)',
  traded_cost: "His cost was inside a daily bar in the 5 sessions up to the story — from saved bars only; 'unchecked' when this stock's history isn't saved",
  ema30_zone: 'Price -3% to +8% of EMA30 — he buys the turn off EMA30',
  near_ema20: 'Price 0-6% above EMA20 — he never chases',
  volatile: 'A 5-day range of 12%+ — his names move 4%+ a day',
  up_today: "A green day — his Turn-Up Day rule (70% vs 44% win rate when met vs not)",
  sweet_spot: '7-35% under the 52-week high — a pullback in an uptrend',
  his_sector: 'In a sector his recent posts call strong',
}

/** Read pasted / picked image files into base64 data URLs. */
function filesToDataUrls(files: FileList | File[], add: (u: string) => void) {
  for (const f of Array.from(files)) {
    if (!f.type.startsWith('image/')) continue
    const reader = new FileReader()
    reader.onload = () => add(String(reader.result))
    reader.readAsDataURL(f)
  }
}
const pastedImages = (e: React.ClipboardEvent) =>
  Array.from(e.clipboardData?.items ?? [])
    .filter((it) => it.type.startsWith('image/'))
    .map((it) => it.getAsFile())
    .filter((f): f is File => f != null)

/** A story screenshot, full size; click or Esc closes. */
export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div role="dialog" onClick={onClose} className="fixed inset-0 z-[80] flex cursor-zoom-out items-center justify-center bg-black/85 p-4">
      <img src={src} alt="story screenshot" className="max-h-full max-w-full rounded-lg object-contain shadow-2xl" />
    </div>
  )
}

/** Thumbnails of a pick's story screenshots (tap to enlarge). */
function Shots({ srcs, onRemove, small = false }: { srcs: string[]; onRemove?: (i: number) => void; small?: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  if (!srcs.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {srcs.map((src, i) => (
        <div key={src.slice(-40) + i} className="relative">
          <button type="button" onClick={() => setOpen(src)} title="Enlarge" className="block cursor-zoom-in">
            <img src={src} alt={`story ${i + 1}`} className={`rounded-md border border-hairline object-cover object-top ${small ? 'h-16 w-[2.25rem]' : 'h-28 w-[3.25rem] sm:h-32 sm:w-[3.75rem]'}`} />
          </button>
          {onRemove && (
            <button type="button" onClick={() => onRemove(i)} title="Remove"
              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-hairline bg-page text-[11px] text-ink-2 hover:text-down">
              ✕
            </button>
          )}
        </div>
      ))}
      {open && <Lightbox src={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

const money = (v: number) => `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
const nice = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const nyToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
}

function Chip({ k, ok, value }: { k: string; ok: boolean | null; value: string }) {
  const cls =
    ok === true
      ? 'border-up/40 bg-up/10 text-up'
      : ok === false
        ? 'border-hairline text-ink-muted line-through decoration-ink-muted/50'
        : 'border-dashed border-edge text-ink-muted'
  return (
    <span title={`${CHECK_TIP[k] ?? k} — ${value}`} className={`whitespace-nowrap rounded-md border px-1.5 py-px text-[10px] font-medium ${cls}`}>
      {ok === true ? '✓ ' : ok === false ? '' : '? '}
      {CHECK_LABEL[k] ?? k}
    </span>
  )
}

function Candidate({ c, rank, top, account }: { c: DecodeCandidate; rank: number; top: number; account: Account }) {
  const lead = rank === 1
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${
        lead ? 'border-brand/60 bg-brand/5 shadow-[0_0_18px_-6px_color-mix(in_srgb,var(--color-brand)_55%,transparent)]' : 'border-hairline bg-page/30'
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="w-5 text-[11px] font-semibold tabular-nums text-ink-muted">#{rank}</span>
        <TickerLink code={c.code} account={account} className="font-semibold">
          {displayCode(c.code)}
        </TickerLink>
        <span className="min-w-0 max-w-[12rem] truncate text-[12px] text-ink-muted">{c.name}</span>
        {lead && (
          <span className="rounded-full border border-brand/60 bg-brand/15 px-2 py-px text-[10px] font-bold uppercase tracking-wide text-brand">
            Most Likely
          </span>
        )}
        <span className="ml-auto text-[12px] tabular-nums text-ink-2">{money(c.price)}</span>
        <span className="flex w-24 items-center gap-1.5">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
            <span
              className={`block h-full rounded-full ${lead ? 'bg-brand' : 'bg-[#3987e5]'}`}
              style={{ width: `${Math.max(4, (c.score / Math.max(top, 1)) * 100)}%` }}
            />
          </span>
          <span className="w-6 text-right text-[11px] font-semibold tabular-nums text-ink-2">{c.score}</span>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1 pl-7">
        {Object.entries(c.checks).map(([k, v]) => (
          <Chip key={k} k={k} ok={v.ok} value={v.value} />
        ))}
      </div>
    </div>
  )
}

// 100% is only for a name a story has SHOWN (confirmed = exactly 1); odds stop at 99.9%
const pctTxt = (x: number) =>
  (x >= 1 ? '100%' : x >= 0.995 ? `${Math.min(99.9, Math.floor(x * 1000) / 10).toFixed(1)}%` : x >= 0.1 ? `${Math.round(x * 100)}%` : `${(x * 100).toFixed(1)}%`)
const short = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—'

/** One candidate with its odds and how it fared against each story's price. */
function OddsCandidate({ c, d: listed, rank, account }: { c: StoryCandidate; d?: DecodeCandidate; rank: number; account: Account }) {
  // Today's screen dropped this name (e.g. it sits within 3% of its high): its checks come from saved daily bars.
  const d = listed ?? c.pattern ?? undefined
  const asof = !listed && c.pattern ? ` · daily bars to ${short(c.pattern.asof)}` : ''
  // A name with no price data was never tested — it can't be the leader.
  const lead = rank === 1 && !c.unchecked
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${
        lead ? 'border-brand/60 bg-brand/5 shadow-[0_0_18px_-6px_color-mix(in_srgb,var(--color-brand)_55%,transparent)]' : 'border-hairline bg-page/30'
      } ${(c.missed > 0 || c.unchecked) && !lead ? 'opacity-70' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="w-5 text-[11px] font-semibold tabular-nums text-ink-muted">#{rank}</span>
        <TickerLink code={c.code} account={account} className="font-semibold">
          {displayCode(c.code)}
        </TickerLink>
        <span className="min-w-0 max-w-[12rem] truncate text-[12px] text-ink-muted">{c.name}</span>
        {d && <span className="text-[12px] tabular-nums text-ink-2">{money(d.price)}</span>}
        {c.unchecked && (
          <span
            title="moomoo has no prices for this name (OTC), so no story could test it — its odds are only the starting guess"
            className="whitespace-nowrap rounded-md border border-dashed border-edge px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-ink-muted"
          >
            Unchecked · No Price Data
          </span>
        )}
        <span className="ml-auto flex w-32 items-center gap-1.5">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
            <span
              className={`block h-full rounded-full transition-[width] duration-500 ${lead ? 'bg-brand' : 'bg-[#3987e5]'}`}
              style={{ width: `${Math.max(2, c.prob * 100)}%` }}
            />
          </span>
          <span className={`w-11 text-right text-[12px] font-bold tabular-nums ${lead ? 'text-brand' : 'text-ink-2'}`}>{pctTxt(c.prob)}</span>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1 pl-7">
        {c.checks.map((k, i) => (
          <span
            key={i}
            title={k.detail}
            className={`whitespace-nowrap rounded-md border px-1.5 py-px text-[10px] font-medium tabular-nums ${
              k.ok === true
                ? k.near
                  ? 'border-dashed border-up/40 bg-up/5 text-up' // a few cents off: counts, less than an exact match
                  : 'border-up/40 bg-up/10 text-up'
                : k.ok === false
                  ? 'border-down/40 bg-down/5 text-down line-through decoration-down/40'
                  : 'border-dashed border-edge text-ink-muted'
            }`}
          >
            {k.ok === true ? (k.near ? '≈' : '✓') : k.ok === false ? '✕' : '?'}{' '}
            {k.name_hint
              ? 'Name'
              : k.twin && c.twin
                ? `⇄ ${c.twin.fit ? `${c.twin.fit.beta}×` : `${c.twin.mult}× ETF on`} ${c.twin.underlying.split('.').pop()}`
                : `${short(k.date)} ${k.price != null ? money(k.price) : ''}`}
            {k.timed ? ' ⏱' : ''}
          </span>
        ))}
        {d &&
          Object.entries(d.checks)
            .filter(([k]) => k !== 'price_match')
            .map(([k, v]) => <Chip key={k} k={k} ok={v.ok} value={v.value + asof} />)}
      </div>
    </div>
  )
}

/** The headline: confirmed / near-certain / most likely, from every story. */
function OddsBanner({ ev, account }: { ev: StoryEvidence; account: Account }) {
  const lead = ev.candidates.find((c) => !c.unchecked) ?? ev.candidates[0]
  if (!lead) return null
  const code = ev.confirmed ?? lead.code
  // Timed stories can rule the whole list out: say so rather than crown a
  // 6% leader.
  if (ev.status !== 'confirmed' && ev.other_prob > lead.prob) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-edge bg-page/40 px-3 py-2 text-ink-2">
        <span className="text-[10px] font-bold uppercase tracking-wider">Not On The List Yet</span>
        <span className="text-[18px] font-bold tabular-nums">{pctTxt(ev.other_prob)}</span>
        <span className="text-[12px] text-ink-muted">
          no candidate is within a few cents of his price at the timed minutes · closest {displayCode(lead.code)} {pctTxt(lead.prob)}
        </span>
      </div>
    )
  }
  const tone =
    ev.status === 'confirmed'
      ? 'border-up/60 bg-up/10 text-up'
      : ev.status === 'near_certain'
        ? 'border-brand/60 bg-brand/10 text-brand'
        : 'border-edge bg-page/40 text-ink-2'
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 ${tone}`}>
      <span className="text-[10px] font-bold uppercase tracking-wider">
        {ev.status === 'confirmed' ? '✓ Confirmed' : ev.status === 'near_certain' ? 'Near Certain' : 'Most Likely'}
      </span>
      <TickerLink code={code} account={account} className="text-[15px] font-bold">
        {displayCode(code)}
      </TickerLink>
      <span className="text-[18px] font-bold tabular-nums">{ev.status === 'confirmed' ? '100%' : pctTxt(lead.prob)}</span>
      <span className="text-[12px] text-ink-muted">
        {ev.status === 'confirmed'
          ? 'the name is public now'
          : `held the price in ${lead.matched} of ${ev.stories} ${ev.stories === 1 ? 'story' : 'stories'} · another stock ${pctTxt(ev.other_prob)}`}
      </span>
    </div>
  )
}

/** Every sighting of the position, oldest first. */
function StoryTimeline({ ev }: { ev: StoryEvidence }) {
  if (!ev.observations.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="w-full text-[10px] font-semibold uppercase tracking-wider text-ink-muted">Stories</span>
      {ev.observations.map((o, i) => (
        <span
          key={i}
          title={o.sessions.length > 1 ? `US session ${o.sessions.join(' or ')}` : `US session ${o.sessions[0] ?? '—'}`}
          className={`rounded-full border px-2 py-px tabular-nums ${o.name ? 'border-up/50 text-up' : 'border-hairline text-ink-2'}`}
        >
          {short(o.sessions[0] ?? null)}
          {o.sessions.length > 1 ? '±' : ''} · {money(o.price)}
          {o.pnl_pct != null ? ` · ${o.pnl_pct >= 0 ? '+' : ''}${o.pnl_pct.toFixed(2)}%` : ''}
          {o.first ? ' · first' : ''}
          {o.name ? ` · shown as ${o.name}` : ''}
          {o.clock?.trusted && (
            <span
              className="ml-1 text-[#3987e5]"
              title={`Screenshot timed by ${o.clock.anchors.join(' + ')} at their on-screen prices (fit ${o.clock.fit}%)`}
            >
              · ⏱ {o.clock.at.slice(11, 16)} ET {o.clock.session}
            </span>
          )}
        </span>
      ))}
    </div>
  )
}

function PickCard({ p, account, onChange }: { p: TraderPick; account: Account; onChange: () => void }) {
  const canWrite = useCanWrite()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [reveal, setReveal] = useState('')
  const [showAll, setShowAll] = useState(false)
  const moreRef = useRef<HTMLInputElement>(null)
  const addMore = (files: FileList | File[]) => {
    const got: string[] = []
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
    filesToDataUrls(list, (u) => {
      got.push(u)
      if (got.length === list.length) addTraderPickImages(p.id, got).then(onChange).catch(() => pushToast('Could not save the screenshot', { tone: 'error' }))
    })
  }
  const r = p.result
  const cands = r?.candidates ?? []
  const ev = p.evidence
  const odds = ev?.candidates ?? []
  const byCode = new Map(cands.map((c) => [c.code, c]))
  const shownOdds = showAll ? odds : odds.slice(0, 5)
  const shown = showAll ? cands : cands.slice(0, 5)
  // the story odds outrank the pattern screen: a different leader at 50%+
  // (e.g. a name-hint ETF the screen can't list) hides the screen's suggestion
  const oddsLead = odds.find((c) => !c.unchecked)
  const strongLead = oddsLead && oddsLead.prob >= 0.5 ? oddsLead : null
  const s = r?.suggestion && (!strongLead || strongLead.code === r.suggestion.code) ? r.suggestion : null
  const recheck = async () => {
    setBusy(true)
    try {
      await refreshTraderEvidence(p.id)
      onChange()
    } catch (e) {
      pushToast(`Re-check failed: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const markRevealed = async () => {
    if (!reveal.trim()) return
    const res = await revealTraderPick(p.id, reveal)
    pushToast(
      res.revealed_rank
        ? `${displayCode(res.revealed_code ?? '')} was #${res.revealed_rank} on the list`
        : `${displayCode(res.revealed_code ?? '')} wasn't on the list`,
      { tone: res.revealed_rank === 1 ? 'success' : 'info' },
    )
    onChange()
  }
  const drop = async () => {
    if (!(await confirm({ title: 'Remove this pick?', message: 'It leaves the list (logged by mistake, or sold before he revealed it).', confirmLabel: 'Remove', tone: 'danger' }))) return
    await dropTraderPick(p.id)
    onChange()
  }
  if (p.status === 'revealed') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-page/30 px-3 py-2 text-[12px]">
        {p.images[0] && <Shots srcs={p.images.slice(0, 1)} />}
        <span className="text-ink-muted">{nice(p.story_date)}</span>
        <span className="tabular-nums text-ink-2">
          {p.qty?.toLocaleString()} × {money(p.cost)}
        </span>
        <span className="text-ink-muted">→ revealed</span>
        <TickerLink code={p.revealed_code ?? ''} account={account} className="font-semibold">
          {displayCode(p.revealed_code ?? '')}
        </TickerLink>
        <span
          className={`ml-auto rounded-full border px-2 py-px text-[11px] font-semibold ${
            p.revealed_rank === 1 ? 'border-up/50 bg-up/10 text-up' : p.revealed_rank ? 'border-warn/50 text-warn' : 'border-edge text-ink-muted'
          }`}
        >
          {p.revealed_rank === 1 ? '✓ Our #1' : p.revealed_rank ? `Our #${p.revealed_rank}` : 'Not on our list'}
          {p.evidence?.status === 'confirmed' ? ' · 100%' : ''}
        </span>
      </div>
    )
  }
  const fact = (label: string, value: React.ReactNode) => (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className="truncate text-[13px] font-semibold tabular-nums text-ink">{value}</p>
    </div>
  )
  return (
    <div className="@container/pick rounded-xl border border-hairline bg-surface p-3.5">
      <div className="grid gap-4 @3xl/pick:grid-cols-[15.5rem_minmax(0,1fr)]">
      {/* left: what the story shows */}
      <div className="min-w-0 space-y-3 @3xl/pick:border-r @3xl/pick:border-hairline @3xl/pick:pr-4">
        <div className="flex items-center gap-2">
          <span className="rounded-md border border-edge bg-page px-2 py-0.5 text-[12px] font-semibold text-ink">▒▒▒ Blurred</span>
          <span className="text-[12px] text-ink-muted">story {nice(p.story_date)}</span>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {fact('Position', `${p.qty ? `${p.qty.toLocaleString()} × ` : ''}${money(p.cost)}`)}
          {fact('Size', r?.size != null ? `≈ $${(r.size / 1000).toFixed(0)}k` : '—')}
          {fact('Story Price', p.last_price != null ? money(p.last_price) : '—')}
          {fact('Name Shows', p.note?.match(/“([^”]+)”/)?.[1] ?? '—')}
        </div>
        {p.note && !/“[^”]+”/.test(p.note) && <p className="text-[12px] text-ink-2">{p.note}</p>}
        <div className="flex flex-wrap items-end gap-2" onPaste={(e) => { const f = pastedImages(e); if (f.length) addMore(f) }}>
          <Shots srcs={p.images} small />
          <input ref={moreRef} type="file" accept="image/*" multiple hidden onChange={(e) => e.target.files && addMore(e.target.files)} />
          <button type="button" disabled={!canWrite} onClick={() => moreRef.current?.click()} title="Add a story screenshot"
            className="flex h-16 w-[2.25rem] cursor-pointer items-center justify-center rounded-md border border-dashed border-edge text-[16px] text-ink-muted hover:text-ink disabled:opacity-40">
            +
          </button>
        </div>
        {ev && ev.stories > 0 && <StoryTimeline ev={ev} />}
      </div>

      {/* right: which stock it is */}
      <div className="min-w-0">
      {ev && (ev.stories > 1 || strongLead) && <OddsBanner ev={ev} account={account} />}

      {s && (
        <div className="mt-3 rounded-lg border border-up/50 bg-up/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-up/20 px-2 py-px text-[10px] font-bold uppercase tracking-wide text-up">Suggested Setup</span>
            <TickerLink code={s.code} account={account} className="text-[15px] font-bold">
              {displayCode(s.code)}
            </TickerLink>
            <span className="text-[12px] text-ink-muted">{s.why}</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
            {[
              ['Entry ≈', money(s.entry), 'text-ink'],
              ['Stop (his ~5%)', money(s.stop), 'text-down'],
              ['First Target (+11%)', money(s.target), 'text-up'],
              ['Reward : Risk', s.rr != null ? `${s.rr} : 1` : '—', 'text-ink'],
            ].map(([l, v, c]) => (
              <div key={l} className="rounded-md border border-hairline bg-page/40 px-2 py-1.5">
                <p className="text-[10px] uppercase tracking-wider text-ink-muted">{l}</p>
                <p className={`font-semibold tabular-nums ${c}`}>{v}</p>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-ink-muted">
            His pattern and his numbers, measured from 42 trades — not advice. Stop and target are set off his cost, so check them against today's price.
          </p>
        </div>
      )}

      <div className="mt-3 space-y-1.5 first:mt-0">
        {!r && <p className="text-[12px] text-ink-muted">Not checked yet.</p>}
        {r && cands.length === 0 && (
          <p className="text-[12px] text-ink-muted">
            No US stock in {money(r.band[0])}–{money(r.band[1])} fits his pattern right now ({r.screened} screened).
          </p>
        )}
        {odds.length > 0
          ? shownOdds.map((c, i) => <OddsCandidate key={c.code} c={c} d={byCode.get(c.code)} rank={i + 1} account={account} />)
          : shown.map((c, i) => <Candidate key={c.code} c={c} rank={i + 1} top={cands[0]?.score ?? 1} account={account} />)}
        {(odds.length || cands.length) > 5 && (
          <ShowMoreButton extra={(odds.length || cands.length) - 5} open={showAll} onToggle={() => setShowAll((v) => !v)} label={`Show All ${odds.length || cands.length}`} lessLabel="Show Top 5" />
        )}
      </div>
      </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
        {r && (
          <span className="text-[11px] text-ink-muted">
            {r.screened} screened in {money(r.band[0])}–{money(r.band[1])} · checked {ago(r.decoded_at)}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy || !canWrite} title={canWrite ? 'Re-run the screen with today’s prices and re-score every story (downloads the leading names’ daily bars)' : CANNOT_WRITE_HINT} onClick={recheck}
            className="cursor-pointer rounded-md border border-edge px-2.5 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink disabled:cursor-default disabled:opacity-40">
            {busy ? 'Checking…' : '↻ Re-check'}
          </button>
          <input value={reveal} onChange={(e) => setReveal(e.target.value)} placeholder="Revealed as…"
            onKeyDown={(e) => e.key === 'Enter' && markRevealed()}
            className="w-28 rounded-md border border-hairline bg-page px-2 py-1 text-[12px] uppercase text-ink outline-none focus:border-edge" />
          <button type="button" disabled={!reveal.trim() || !canWrite} onClick={markRevealed}
            className="cursor-pointer rounded-md border border-up/50 px-2.5 py-1 text-[12px] font-semibold text-up hover:bg-up/10 disabled:cursor-default disabled:opacity-40">
            Mark Revealed
          </button>
          <button type="button" disabled={!canWrite} onClick={drop} title="Remove"
            className="cursor-pointer rounded-md px-1.5 py-1 text-[13px] text-ink-muted hover:text-down disabled:opacity-40">
            ✕
          </button>
        </span>
      </div>
    </div>
  )
}

/** Drop in any later story: Claude reads it, each row is matched to a pick by
 *  shares + cost, and the odds update. A blurred row nobody logged becomes a
 *  new pick; a row that now shows its ticker confirms it. */
function StoryDrop({ trader, onDone, extra }: { trader: string; onDone: () => void; extra?: React.ReactNode }) {
  const canWrite = useCanWrite()
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [over, setOver] = useState(false)
  const describe = (r: StoryUploadResult) => {
    const k = r.summary.kind
    if (k && k !== 'holdings') {
      const label = { trade_review: 'Trade review', monthly_recap: 'Monthly recap', market_view: 'Market view', other: 'Post' }[k]
      const day = r.summary.story_date
      return `${label} → saved to Mentor’s Journal · ${day ? `posted ${short(day)}` : 'date not shown in this screenshot'}`
    }
    const when = r.sessions.length ? `${short(r.sessions[r.sessions.length - 1])}${r.sessions.length > 1 ? `–${short(r.sessions[0])}` : ''}` : '?'
    const parts = [`Story ${r.read.posted_ago ?? ''} → US session ${when}`.replace('  ', ' ')]
    const m = r.summary.matched.length
    if (m) parts.push(`${m} blurred pick${m > 1 ? 's' : ''} updated`)
    for (const v of r.summary.revealed) parts.push(`✓ ${displayCode(v.code)} confirmed`)
    if (r.summary.new.length) parts.push(`${r.summary.new.length} new blurred pick${r.summary.new.length > 1 ? 's' : ''}`)
    if (r.summary.known.length) parts.push(`public: ${r.summary.known.join(', ')}`)
    if (!m && !r.summary.new.length && !r.summary.revealed.length) parts.push('nothing new (already logged)')
    return parts.join(' · ')
  }
  const run = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    if (!imgs.length || !canWrite) return
    const urls: string[] = []
    filesToDataUrls(imgs, (u) => {
      urls.push(u)
      if (urls.length < imgs.length) return
      void (async () => {
        const lines: string[] = []
        for (let i = 0; i < urls.length; i++) {
          setBusy(urls.length > 1 ? `Reading story ${i + 1} of ${urls.length}…` : 'Reading the story…')
          try {
            lines.push(describe(await addTraderStory(trader, urls[i])))
          } catch (e) {
            lines.push(`✕ ${e instanceof Error ? e.message : String(e)}`)
          }
          setLog([...lines])
        }
        setBusy(null)
        onDone()
        window.dispatchEvent(new Event(STORY_EVENT))
      })()
    })
  }
  return (
    <div
      onPaste={(e) => { const f = pastedImages(e); if (f.length) { e.preventDefault(); run(f) } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); run(Array.from(e.dataTransfer.files)) }}
      tabIndex={0}
      className={`mt-3 rounded-lg border border-dashed p-3 outline-none transition focus-visible:border-brand ${
        over ? 'border-brand bg-brand/10' : 'border-brand/40 bg-brand/[0.03]'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-ink">📸 Story Update</span>
        <span className="text-[12px] text-ink-muted">
          drop, paste or pick any of his holdings stories — new or old, blurred or not
        </span>
        <input ref={ref} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) run(Array.from(e.target.files)); e.target.value = '' }} />
        <span className="ml-auto" />
        {extra}
        <button
          type="button"
          disabled={!!busy || !canWrite}
          title={canWrite ? undefined : CANNOT_WRITE_HINT}
          onClick={() => ref.current?.click()}
          className="cursor-pointer rounded-md border border-brand/60 bg-brand/10 px-3 py-1 text-[12px] font-semibold text-brand hover:bg-brand/20 disabled:cursor-default disabled:opacity-40"
        >
          {busy ?? 'Add Screenshots'}
        </button>
      </div>
      {busy && (
        <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-edge">
          <div className="h-full w-1/3 animate-[ui-slide-in_1.2s_ease-in-out_infinite] rounded-full bg-brand" />
        </div>
      )}
      {log.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11.5px] text-ink-2">
          {log.map((l, i) => (
            <li key={i} className={l.startsWith('✕') ? 'text-down' : ''}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function BlurredPicks({ trader, account }: { trader: string; account: Account }) {
  const picks = usePolling(() => getTraderPicks(trader), 600_000, [trader])
  const canWrite = useCanWrite()
  const [form, setForm] = useState({ story_date: nyToday(), qty: '', cost: '', last_price: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [shots, setShots] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const addShot = (u: string) => setShots((cur) => [...cur, u])
  const open = (picks.data?.pending ?? []).filter((p) => p.status === 'open')
  const revealed = (picks.data?.pending ?? []).filter((p) => p.status === 'revealed')
  const acc = picks.data?.accuracy
  const [manual, setManual] = useState(false)
  const [showRevealed, setShowRevealed] = useLocalState('mentor.picks.revealed', false)
  const add = async () => {
    const cost = Number(form.cost)
    if (!(cost > 0)) return
    setBusy(true)
    try {
      await addTraderPick(trader, {
        story_date: form.story_date,
        cost,
        qty: form.qty ? Number(form.qty.replace(/,/g, '')) : null,
        last_price: form.last_price ? Number(form.last_price) : null,
        note: form.note || null,
        images: shots,
      })
      setForm({ story_date: nyToday(), qty: '', cost: '', last_price: '', note: '' })
      setShots([])
      picks.refresh?.()
    } catch (e) {
      pushToast(`Couldn't check it: ${e instanceof Error ? e.message : e}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const input = 'rounded-md border border-hairline bg-page px-2 py-1.5 text-[13px] tabular-nums text-ink outline-none focus:border-edge'
  return (
    <section className="rounded-xl border border-brand/30 bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[14px] font-semibold text-ink">Blurred Picks</h3>
        <span className="text-[12px] text-ink-muted">his new positions not public yet — which stock is it?</span>
        <InfoTip content="Drop in each holdings story he posts — Claude reads it and matches every row to a pick by shares + cost. Each story is one more price the hidden stock must have traded at that day, so candidates whose daily bar never held it drop away and the odds move to the one that fits them all. 100% only when a story shows the name. Or type a new pick by hand: One moomoo screen (no history quota) finds US stocks near that price in his kind of setup — uptrend, 3-55% under the 52-week high, volatile — and ranks them on the rest of his pattern. The top one is highlighted; a clear leader that meets most of it becomes a Suggested Setup. When he reveals it, mark the ticker so the hit rate below stays measured." />
        {acc && acc.revealed > 0 && (
          <span className="ml-auto rounded-full border border-edge px-2 py-0.5 text-[11px] tabular-nums text-ink-2">
            Decoder: #1 right {acc.top1}/{acc.revealed} · top 3 {acc.top3}/{acc.revealed}
          </span>
        )}
      </div>

      <StoryDrop trader={trader} onDone={() => picks.refresh?.()} extra={
        <button type="button" onClick={() => setManual(!manual)} aria-expanded={manual}
          className={`cursor-pointer rounded-md px-2 py-1 text-[12px] font-medium ${manual ? 'text-brand' : 'text-ink-muted hover:text-ink'}`}>
          {manual ? 'Close' : 'Enter By Hand'}
        </button>
      } />

      {manual && (
      <div className="ui-rise">
      <div
        onPaste={(e) => { const f = pastedImages(e); if (f.length) { e.preventDefault(); filesToDataUrls(f, addShot) } }}
        className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[9rem_6.5rem_6.5rem_7rem_minmax(0,1fr)_auto]"
      >
        <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
          Story Date
          <input type="date" value={form.story_date} onChange={(e) => setForm({ ...form, story_date: e.target.value })} className={input} />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
          Shares
          <input inputMode="numeric" value={form.qty} placeholder="3,000" onChange={(e) => setForm({ ...form, qty: e.target.value })} className={input} />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
          His Cost
          <input inputMode="decimal" value={form.cost} placeholder="24.50" onChange={(e) => setForm({ ...form, cost: e.target.value })} className={input} />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
          Story Price
          <input inputMode="decimal" value={form.last_price} placeholder="24.83" onChange={(e) => setForm({ ...form, last_price: e.target.value })} className={input} />
        </label>
        <label className="col-span-2 flex flex-col gap-0.5 text-[10px] uppercase tracking-wider text-ink-muted sm:col-span-1">
          Note
          <input value={form.note} placeholder="caption, name hint…" onChange={(e) => setForm({ ...form, note: e.target.value })} className={`${input} tabular-nums-none`} />
        </label>
        <button type="button" onClick={add} disabled={busy || !canWrite || !(Number(form.cost) > 0)}
          title={canWrite ? undefined : CANNOT_WRITE_HINT}
          className="col-span-2 cursor-pointer self-end rounded-md border border-brand/60 bg-brand/10 px-3 py-1.5 text-[13px] font-semibold text-brand hover:bg-brand/20 disabled:cursor-default disabled:opacity-40 sm:col-span-1">
          {busy ? 'Finding…' : 'Find The Stock'}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-end gap-2">
        <Shots srcs={shots} onRemove={(i) => setShots((cur) => cur.filter((_, j) => j !== i))} />
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) filesToDataUrls(e.target.files, addShot); e.target.value = '' }} />
        <button type="button" onClick={() => fileRef.current?.click()}
          className="cursor-pointer rounded-md border border-dashed border-edge px-2.5 py-1.5 text-[12px] text-ink-muted hover:text-ink">
          📎 Attach Story Screenshot
        </button>
        <span className="text-[11px] text-ink-muted">or paste it (Ctrl/⌘-V) into any field above</span>
      </div>
      </div>
      )}

      {picks.error && <div className="mt-3"><ErrorNote onRetry={picks.refresh}>{picks.error}</ErrorNote></div>}
      <div className="mt-3 space-y-3">
        {open.map((p) => (
          <PickCard key={p.id} p={p} account={account} onChange={() => picks.refresh?.()} />
        ))}
        {picks.data && open.length === 0 && (
          <p className="text-[12px] text-ink-muted">No blurred picks open. When his story shows a new blurred stock, add it above.</p>
        )}
      </div>
      {revealed.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-hairline pt-3 text-[12px]">
          <button type="button" onClick={() => setShowRevealed(!showRevealed)} aria-expanded={showRevealed}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted hover:text-ink">
            <svg viewBox="0 0 16 16" fill="none" className={`h-3 w-3 transition-transform ${showRevealed ? 'rotate-90' : ''}`} aria-hidden>
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Revealed {revealed.length}
          </button>
          {showRevealed &&
            revealed.map((p) => (
              <span key={p.id} title={`${nice(p.story_date)} · ${p.qty?.toLocaleString() ?? '?'} × ${money(p.cost)}`}
                className="ui-rise inline-flex items-center gap-1.5 rounded-full border border-hairline bg-page/40 px-2 py-0.5">
                <TickerLink code={p.revealed_code ?? ''} account={account} className="font-semibold">
                  {displayCode(p.revealed_code ?? '')}
                </TickerLink>
                <span className="text-[11px] tabular-nums text-ink-muted">{short(p.story_date)}</span>
                <span className={`text-[11px] font-semibold ${p.revealed_rank === 1 ? 'text-up' : p.revealed_rank ? 'text-warn' : 'text-ink-muted'}`}>
                  {p.revealed_rank === 1 ? '✓ Our #1' : p.revealed_rank ? `Our #${p.revealed_rank}` : 'Not listed'}
                </span>
              </span>
            ))}
        </div>
      )}
    </section>
  )
}
