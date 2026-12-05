import { LevelActions } from './LevelActions'
import { shortSource } from '../../lib/planLevels'
import { openTicket, type TicketRequest } from '../../lib/orderTicket'
import { planTicket } from '../../lib/planTicket'
import { useEffect, useMemo, useRef, useState } from 'react'
import { checkVideoNotes, deleteVideoNote, getPositions, getVideoNotes, getVideoTranscript } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { useCardOpen } from '../../hooks/useCardOpen'
import { displayCode } from '../../lib/format'
import type { Account, SourceScoreboard, VideoNote, VideoPlan } from '../../types'
import { SourceRecord } from './SourceRecord'
import { StockChartModal, type StockChartTarget } from '../charts/StockChartModal'
import { useConfirm } from '../ui/ConfirmDialog'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { CopyPrompt, renderSummary } from './summaryRender'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { Collapse, ExpandIcon, ReadMoreButton } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const VIDEOS_FIRST = 6

const symOf = (t: string) => (t.split('.').pop() ?? t).toUpperCase()
// Unlike lib/format's withMarket, this also uppercases a bare symbol — video
// plan codes come from free-text summaries and aren't guaranteed cased.
const withMkt = (code: string) => (code.includes('.') ? code : `US.${symOf(code)}`)

/** Known channels → the channel page and a short keyword for the copy-prompt
 *  ("summarize the latest <keyword> video"). Unknown channels fall back to the
 *  channel name. */
const CHANNELS: Record<string, { url: string; keyword: string }> = {
  'Nova Markets': { url: 'https://www.youtube.com/@NovaMarkets', keyword: 'Nova' },
  'Ridge Markets': { url: 'https://www.youtube.com/@RidgeMarkets', keyword: 'Ridge' },
  'Atlas Markets': { url: 'https://www.youtube.com/@atlas-markets', keyword: 'Atlas' },
  'Sunrise Finance': { url: 'https://www.youtube.com/@SunriseFinance', keyword: 'sunrise' },
  'Harbor Stocks': { url: 'https://www.youtube.com/@harbor-stocks', keyword: 'harbor' },
  'Lumen Money': { url: 'https://www.youtube.com/@lumen-money', keyword: 'lumen' },
  'Talk Invest': { url: 'https://www.youtube.com/@talk-invest', keyword: 'talkinv' },
  'Cafe Stocks': { url: 'https://www.youtube.com/@cafe-stocks', keyword: 'nick' },
  'Course Author': { url: 'https://www.youtube.com/@course-author', keyword: 'Course Author' },
}
const keywordFor = (chan: string | null) =>
  (chan && CHANNELS[chan]?.keyword) || (chan ?? 'latest')

const STANCE: Record<string, { label: string; cls: string }> = {
  bullish: { label: '看多 Bullish', cls: 'border-up/50 bg-up/10 text-up' },
  bearish: { label: '看空 Bearish', cls: 'border-down/50 bg-down/10 text-down' },
  neutral: { label: '中性 Neutral', cls: 'border-edge text-ink-2' },
  watch: { label: '观望 Watch', cls: 'border-warn/50 bg-warn/10 text-warn' },
}

/** One stock the presenter is watching: stance + the levels they named, linked
 *  to the stock page and the annotated chart (connects to the rest of the app). */
function PlanCard({
  plan,
  account,
  held,
  onChart,
  channel,
  date,
}: {
  plan: VideoPlan
  account: Account
  held: Set<string>
  onChart: (code: string, trade?: TicketRequest | null) => void
  channel?: string | null
  /** the video's date - stamped on any line added from this card */
  date?: string | null
}) {
  const sym = symOf(plan.code)
  const own = held.has(sym)
  const st = STANCE[plan.stance] ?? STANCE.watch
  const rows: [string, string | null, string][] = [
    ['入场 Entry', plan.entry, 'text-[#4a94ea]'],
    ['支撑 Support', plan.support, 'text-up'],
    ['阻力 Resist', plan.resistance, 'text-down'],
    ['止损 Stop', plan.stop, 'text-down'],
  ]
  const levels = rows.filter(([, v]) => v)
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-page/40 p-3">
      <div className="flex items-center gap-2">
        <TickerLogo symbol={sym} size={22} />
        <TickerLink code={withMkt(plan.code)} account={account} className="font-semibold">
          {displayCode(plan.code)}
        </TickerLink>
        {own && (
          <span className="rounded-full border border-warn/50 bg-warn/10 px-1.5 py-px text-[10px] font-bold uppercase text-warn">
            ★ Held
          </span>
        )}
        <span className={`ml-auto rounded border px-1.5 py-px text-[11px] font-semibold uppercase ${st.cls}`}>
          {st.label}
        </span>
      </div>
      {plan.name && <p className="-mt-1 truncate text-[12px] text-ink-muted">{plan.name}</p>}

      {levels.length > 0 && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums">
          {levels.map(([label, v, cls]) => (
            <div key={label} className="flex items-baseline justify-between gap-2">
              <span className="text-ink-muted">{label}</span>
              <span className={`font-semibold ${cls}`}>{v}</span>
            </div>
          ))}
        </div>
      )}
      {plan.note && (
        <p className="border-t border-hairline pt-1.5 text-xs leading-snug text-ink-2">{plan.note}</p>
      )}
      <LevelActions code={withMkt(plan.code)} plan={plan} source={shortSource(channel)} date={date} />

      <div className="mt-auto flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onChart(withMkt(plan.code), planTicket(plan, channel ?? null))}
          className="cursor-pointer rounded border border-edge px-2 py-0.5 text-[12px] font-semibold text-ink-2 hover:text-ink"
        >
          📈 图表 Chart
        </button>
        <PlanTradeButton plan={plan} channel={channel ?? null} />
      </div>
    </div>
  )
}



/** "Trade" on a video plan card: the paper ticket prefilled from the levels the
 *  presenter named (entry, stop, resistance as the target), journaled with the
 *  channel as its source. Bearish stances open a sell. */
function PlanTradeButton({ plan, channel }: { plan: VideoPlan; channel: string | null }) {
  const canWrite = useCanWrite()
  const req = planTicket(plan, channel)
  if (!req) return null
  const long = req.side === 'BUY'
  return (
    <button
      type="button"
      disabled={!canWrite}
      title="Open a paper order from these levels"
      onClick={() => openTicket(req)}
      className={`cursor-pointer rounded border px-2 py-0.5 text-[12px] font-semibold disabled:opacity-40 ${
        long ? 'border-up/50 text-up hover:bg-up/10' : 'border-down/50 text-down hover:bg-down/10'
      }`}
    >
      {long ? '▲ Trade' : '▼ Trade'}
    </button>
  )
}

function VideoCard({
  note,
  account,
  held,
  defaultOpen = false,
  focusVideo,
  onChart,
  onChanged,
}: {
  note: VideoNote
  account: Account
  held: Set<string>
  defaultOpen?: boolean
  focusVideo?: string
  onChart: (code: string, trade?: TicketRequest | null) => void
  onChanged: () => void
}) {
  const [open, setOpen] = useCardOpen(`insight.video.open.${note.id}`, defaultOpen)
  const [showRaw, setShowRaw] = useState(false)
  // the list comes without transcripts (they made it ~4 MB); read on first open
  const [transcript, setTranscript] = useState<string | null>(note.transcript)
  useEffect(() => {
    if (!showRaw || transcript != null || !note.has_transcript) return
    let alive = true
    getVideoTranscript(note.id)
      .then((r) => alive && setTranscript(r.transcript ?? ''))
      .catch(() => alive && setTranscript(''))
    return () => {
      alive = false
    }
  }, [showRaw, transcript, note.id, note.has_transcript])
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  // Deep-linked target → make sure its summary is expanded.
  useEffect(() => {
    if (focusVideo && note.video_id === focusVideo) setOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusVideo, note.video_id])
  const owned = note.tickers.filter((t) => held.has(symOf(t)))

  return (
    <div
      id={`iv-${note.video_id}`}
      className="scroll-mt-4 overflow-hidden rounded-xl border border-hairline bg-surface transition-shadow"
    >
      <div className="flex gap-3 p-4">
        <a
          href={note.url}
          target="_blank"
          rel="noreferrer noopener"
          // self-start: as a flex child this anchor otherwise STRETCHES to the
          // full row height, so the absolutely-positioned ▶ centred on `inset-0`
          // landed below the thumbnail (worse on mobile, where the text column
          // wraps taller). Pinning it to its own content keeps ▶ on the image.
          className="group relative shrink-0 self-start"
          title="Open on YouTube"
        >
          <img
            src={note.thumbnail ?? undefined}
            alt=""
            loading="lazy"
            className="block h-[4.5rem] w-32 rounded-lg border border-hairline object-cover"
          />
          <span className="absolute inset-0 flex items-center justify-center text-lg text-white/90 drop-shadow transition group-hover:scale-110">
            ▶
          </span>
        </a>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-down/40 px-1.5 py-px text-[10px] font-bold uppercase text-down">
              ▶ YouTube
            </span>
            {!note.summary && (
              <span className="rounded-full border border-up/50 bg-up/10 px-1.5 py-px text-[10px] font-bold uppercase text-up">
                🆕 New
              </span>
            )}
            <span className="text-xs text-ink-muted">
              {note.channel ?? 'YouTube'}
              {note.published ? ` · ${note.published}` : ''}
            </span>
            {owned.length > 0 && (
              <span className="rounded-full border border-warn/50 bg-warn/10 px-2 py-px text-[11px] font-bold uppercase text-warn">
                ★ Holdings: {owned.map(symOf).join(', ')}
              </span>
            )}
            {note.summary && (
              <span className="text-[11px] font-semibold uppercase text-ink-muted">✓ summary</span>
            )}
          </div>
          <a
            href={note.url}
            target="_blank"
            rel="noreferrer noopener"
            className="line-clamp-2 text-sm font-semibold text-ink hover:underline"
          >
            {note.title}
          </a>
          <div className="mt-1.5 flex items-center gap-3">
            <ReadMoreButton
              open={open}
              onToggle={() => setOpen((v) => !v)}
              label={note.plans.length > 0 ? `Summary · ${note.plans.length} levels` : 'Summary'}
              lessLabel="Hide Summary"
            />
            <button
              type="button"
              onClick={async () => {
                // Confirm first — deletes lose the whole assistant-written
                // summary, which is expensive to regenerate.
                if (
                  !(await confirm({
                    title: 'Delete video summary?',
                    message: `Delete this ${note.channel ?? ''} video summary (${note.published ?? ''})? This can't be undone.`,
                    confirmLabel: 'Delete',
                    tone: 'danger',
                  }))
                )
                  return
                await deleteVideoNote(note.id).catch(() => {})
                onChanged()
              }}
              disabled={!canWrite}
              title={canWrite ? 'Delete this video' : CANNOT_WRITE_HINT}
              className="cursor-pointer text-[12px] font-semibold text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
            >
              ✕
            </button>
          </div>
        </div>
      </div>

      <Collapse open={open}>
        <div className="space-y-4 border-t border-hairline px-4 py-4">
          {note.summary ? (
            renderSummary(note.summary, account)
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-ink-muted">
                No summary yet
                <span className="hidden sm:inline">
                  {' '}
                  — ask me to summarize this video and I’ll write the key points here
                </span>
                .
              </p>
              <CopyPrompt
                text={`summarize the ${note.published ?? ''} ${keywordFor(note.channel)} video`.replace(
                  /\s+/g,
                  ' ',
                )}
              />
            </div>
          )}

          {note.plans.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[#a78bfa]">
                <span className="h-3 w-1 rounded-full bg-[#a78bfa]/70" />
                部署 · Levels to watch
              </p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {note.plans.map((p) => (
                  <PlanCard key={p.code} plan={p} account={account} held={held} onChart={onChart} channel={note.channel} date={note.published} />
                ))}
              </div>
            </div>
          )}

          {(note.transcript || note.has_transcript) && (
            <div>
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className="group flex items-center gap-2 text-xs font-semibold text-ink-2 hover:text-ink"
              >
                Transcript
                <ExpandIcon open={showRaw} size="sm" className="ml-auto" />
              </button>
              <Collapse open={showRaw}>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-hairline bg-page/40 p-3 text-xs leading-relaxed text-ink-2">
                  {transcript ?? 'Loading…'}
                </pre>
</Collapse>
            </div>
          )}
        </div>
</Collapse>
    </div>
  )
}

/** All summarized YouTube videos, filterable by channel. The assistant fetches
 *  a channel's public captions (or transcribes the audio) and writes the
 *  summary + trade plans; the app itself has no YouTube access. */
export function VideoInsight({
  account,
  board,
  focusVideo,
}: {
  account: Account
  /** Measured record per source, fetched once by InsightPage. */
  board?: SourceScoreboard | null
  /** Deep-linked from a stock page: expand (and the page scrolls to) this one. */
  focusVideo?: string
}) {
  const [notes, setNotes] = useState<VideoNote[] | null>(null)
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [chart, setChart] = useState<StockChartTarget | null>(null)
  const [chan, setChan] = useState<string>('')
  const [checking, setChecking] = useState(false)

  const load = async () => {
    try {
      setNotes(await getVideoNotes())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setNotes([])
    }
  }

  const checkNow = async () => {
    setChecking(true)
    try {
      await checkVideoNotes()
      await load()
    } catch {
      /* detection is best-effort */
    } finally {
      setChecking(false)
    }
  }
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(new Set(ps.filter((p) => p.qty).map((p) => symOf(p.code)))))
      .catch(() => {})
  }, [account])

  // Deep-linked from a stock's "What the Sources Say" (e.g. clicking Atlas): the
  // tab shows one channel at a time and defaults to the first one (Ridge), so
  // without this the target video is filtered out and you land on Ridge. Switch
  // the filter to the focused video's own channel, once per deep link.
  const focusedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!focusVideo || !notes || focusedFor.current === focusVideo) return
    const note = notes.find((n) => n.video_id === focusVideo)
    if (note?.channel && note.channel in CHANNELS) {
      setChan(note.channel)
      focusedFor.current = focusVideo
    }
  }, [focusVideo, notes])

  // Restricted to known YouTube channels — a source like Meridian (its own tab,
  // its own layout) shares the video_notes table but must never surface here.
  const channels = useMemo(
    () => [...new Set((notes ?? []).map((n) => n.channel).filter((c): c is string => !!c && c in CHANNELS))],
    [notes],
  )
  // No "All" — one channel at a time; default to the first channel with videos.
  const activeChan = channels.includes(chan) ? chan : channels[0] ?? ''
  const shown = (notes ?? []).filter((n) => n.channel === activeChan)
  // The 6 latest videos; older ones behind Show More (a deep link to an older
  // video opens the full list so it can scroll to it).
  const more = useShowMore(shown, VIDEOS_FIRST, activeChan)
  const focusIdx = focusVideo ? shown.findIndex((n) => n.video_id === focusVideo) : -1
  const visible = focusIdx >= VIDEOS_FIRST ? shown : more.shown
  const promptKw = keywordFor(activeChan || null)
  const channelUrl = (activeChan && CHANNELS[activeChan]?.url) || undefined
  // Pending is computed across all KNOWN channels so a new video on the channel
  // you're not currently viewing still gets surfaced (but Meridian, its own tab,
  // never leaks in here).
  const pending = (notes ?? []).filter((n) => !n.summary && n.channel && n.channel in CHANNELS)

  const loading = notes === null

  return (
    <div className="space-y-4">
      {/* How it works + one-click prompt */}
      {/* The copy-a-prompt row is desktop chrome — you can't paste it into chat
          from the phone anyway — so on mobile only the two things that DO work
          there survive: "Check for new" and this channel's measured record. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-hairline bg-page/40 px-3 py-2 text-xs text-ink-2">
        <span className="hidden sm:inline">▶ To add or refresh, ask me in chat:</span>
        <code className="hidden rounded bg-surface px-1.5 py-0.5 font-semibold text-ink sm:inline">
          summarize the latest {promptKw} video
        </code>
        <span className="hidden sm:inline-flex">
          <CopyPrompt text={`summarize the latest ${promptKw} video`} label="📋 Copy" />
        </span>
        <button
          type="button"
          onClick={checkNow}
          disabled={checking}
          title="Check the followed channels for a new video now"
          className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[12px] font-semibold text-ink-2 hover:text-ink disabled:opacity-50"
        >
          {checking ? 'Checking…' : '🔄 Check for new'}
        </button>
        {channelUrl && (
          <GoLink href={channelUrl} external className="hidden sm:inline-flex">
            Open the Channel
          </GoLink>
        )}
        {/* This channel's measured record, right where you're reading what it
            said — so its hit rate is visible alongside the call, not only on
            the Accuracy tab. */}
        <span className="ml-auto">
          <SourceRecord board={board ?? null} source={activeChan} />
        </span>
      </div>

      {/* New videos detected by the daily watcher, awaiting a summary. Listed
          one per row rather than as a bare count: the count is deliberately
          across ALL channels (so a new video on the tab you're not looking at
          still surfaces), which made a global number sitting above a single
          channel's prompt read as "this channel has 4 unsummarized videos".
          Naming each one also makes the un-summarizable ones — a members-only
          live the watcher couldn't tell was gated — recognisable and skippable
          instead of a banner that can never be cleared.

          Desktop-only: it's a queue of things to PROMPT the assistant for, which
          you can't act on from a phone — there it's just noise above the reading. */}
      {pending.length > 0 && (
        <div className="hidden rounded-lg border border-up/40 bg-up/5 px-3 py-2 text-xs text-ink-2 sm:block">
          <span className="font-semibold text-up">
            🆕 {pending.length} new video{pending.length > 1 ? 's' : ''} awaiting summary
          </span>
          <ul className="mt-1.5 space-y-1">
            {pending.map((n) => (
              <li key={n.id} className="flex items-center gap-2">
                <span className="shrink-0 tabular-nums text-ink-muted">
                  {n.published ?? n.created_at?.slice(0, 10) ?? ''}
                </span>
                <span className="shrink-0 font-semibold">{keywordFor(n.channel)}</span>
                <span className="min-w-0 flex-1 truncate text-ink-muted" title={n.title ?? ''}>
                  {n.title?.trim() || '(no title — probably a gated upload)'}
                </span>
                <CopyPrompt
                  text={`summarize the ${n.published ?? ''} ${keywordFor(n.channel)} video`.replace(/\s+/g, ' ')}
                  label="📋 Prompt"
                />
                <button
                  type="button"
                  title="Not summarizable (e.g. a members-only live) — remove this placeholder. The video itself is untouched."
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: 'Skip this video?',
                        message:
                          'Removes the placeholder so it stops showing as awaiting a summary. Nothing else is deleted, and the watcher will not re-add it.',
                        confirmLabel: 'Skip',
                        tone: 'danger',
                      }))
                    )
                      return
                    await deleteVideoNote(n.id).catch(() => {})
                    void load()
                  }}
                  disabled={!canWrite}
                  className="shrink-0 cursor-pointer rounded border border-hairline px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Skip
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Channel selector — one channel at a time, prominent */}
      {/* Seven channels wrapped onto three rows of big buttons on a phone. Now
          one swipeable row of compact chips; unchanged (wrapped) on desktop. */}
      {channels.length > 1 && (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          {channels.map((c) => {
            const active = activeChan === c
            const n = (notes ?? []).filter((v) => v.channel === c && !v.summary).length
            return (
              <button
                key={c}
                type="button"
                onClick={() => setChan(c)}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-[13px] font-bold transition sm:px-4 sm:py-2.5 sm:text-sm ${
                  active
                    ? 'border-brand bg-brand/10 text-brand shadow-[0_0_0_1px] shadow-brand/30'
                    : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
                }`}
              >
                <span className="text-xs text-down">▶</span>
                {c}
                {n > 0 && (
                  <span className="rounded-full border border-up/50 bg-up/10 px-1.5 text-[10px] font-bold uppercase text-up">
                    🆕 {n}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading ? (
        <SkeletonBar className="h-40 w-full" />
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-10 text-center text-sm text-ink-muted">
          No videos yet. Ask me to “summarize the latest {promptKw} video” and it’ll appear here with
          the levels to watch.
        </p>
      ) : (
        <div className="space-y-3">
          {visible.map((n, i) => (
            <VideoCard
              key={n.id}
              note={n}
              account={account}
              held={held}
              defaultOpen={i === 0}
              focusVideo={focusVideo}
              onChart={(code, trade) => setChart({ code, trade })}
              onChanged={load}
            />
          ))}
          {visible !== shown || more.open ? (
            <ShowMoreButton extra={more.extra} open={more.open} onToggle={more.toggle} noun="videos" />
          ) : null}
        </div>
      )}

      <StockChartModal target={chart} onClose={() => setChart(null)} />
    </div>
  )
}
