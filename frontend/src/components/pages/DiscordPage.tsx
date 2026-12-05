import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDiscordNote,
  deleteDiscordNote,
  getDiscordNotes,
  getPositions,
  patchDiscordNote,
} from '../../api/client'
import { displayCode, withMarket } from '../../lib/format'
import { isFreshDate } from '../../lib/freshness'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import type { Account, DiscordNote } from '../../types'
import { CornerBadge } from '../ui/FreshBadge'
import { ErrorNote } from '../ui/ErrorNote'
import { InfoTip } from '../ui/Tooltip'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { CopyPrompt, renderSummary } from '../insight/summaryRender'
import { Hint } from '../ui/Hint'
import { useCardOpen } from '../../hooks/useCardOpen'
import { useConfirm } from '../ui/ConfirmDialog'
import { ShowMoreButton, useShowMore } from '../ui/ShowMore'
import { Collapse, ExpandIcon } from '../ui/Disclosure'

const DAYS_FIRST = 7

const today = () => new Date().toISOString().slice(0, 10)
const symOf = (t: string) => (t.split('.').pop() ?? t).toUpperCase()

// The channel field defaults to the last one used (persisted), seeded to the
// user's usual source so they rarely have to type it.
const DEFAULT_CHANNEL = 'Profit Academy'
const lastChannel = () => {
  try {
    return localStorage.getItem('discord.channel') || DEFAULT_CHANNEL
  } catch {
    return DEFAULT_CHANNEL
  }
}

/** Read pasted / selected image files into base64 data URLs. */
function filesToDataUrls(files: FileList | File[], add: (u: string) => void) {
  for (const f of Array.from(files)) {
    if (!f.type.startsWith('image/')) continue
    const reader = new FileReader()
    reader.onload = () => add(String(reader.result))
    reader.readAsDataURL(f)
  }
}

/** Paste box: add a day's messages + screenshots. */
function AddForm({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const [date, setDate] = useState(today())
  const [channel, setChannel] = useState(lastChannel)
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const canWrite = useCanWrite()
  const [err, setErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const addImg = (u: string) => setImages((cur) => [...cur, u])

  const onPaste = (e: React.ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData?.items ?? [])
      .filter((it) => it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => f != null)
    if (imgs.length) {
      e.preventDefault() // don't dump the binary into the textarea
      filesToDataUrls(imgs, addImg)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim() && images.length === 0) return
    setBusy(true)
    setErr(null)
    try {
      await addDiscordNote({
        note_date: date,
        channel_label: channel.trim() || null,
        raw_text: text.trim() || '(screenshots only)',
        images,
      })
      try {
        if (channel.trim()) localStorage.setItem('discord.channel', channel.trim())
      } catch {
        // best-effort — a disabled localStorage just won't remember the channel
      }
      setText('')
      setImages([])
      onAdded()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-hairline bg-surface p-5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-ink">Add a Day's Messages</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-ink"
        >
          ✕ Close
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] font-medium uppercase tracking-wider text-ink-muted">Date</span>
          <input
            type="date"
            value={date}
            max={today()}
            onChange={(e) => setDate(e.target.value)}
            className="cursor-pointer rounded-lg border border-hairline bg-page px-2 py-1 text-sm focus:border-edge focus:outline-none"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1">
          <span className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
            Channel (optional)
            <button
              type="button"
              onClick={() => setChannel(DEFAULT_CHANNEL)}
              title={`Quick-fill “${DEFAULT_CHANNEL}”`}
              className="cursor-pointer rounded border border-edge px-1.5 py-px text-[10px] font-semibold normal-case tracking-normal text-ink-2 hover:text-ink"
            >
              ↺ {DEFAULT_CHANNEL}
            </button>
          </span>
          <input
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            placeholder="e.g. #signals · Profit Academy"
            className="rounded-lg border border-hairline bg-page px-2 py-1 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
          />
        </label>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={onPaste}
        rows={6}
        placeholder="Paste the day's messages here — you can paste screenshots too (Ctrl/⌘-V)."
        className="w-full resize-y rounded-lg border border-hairline bg-page px-3 py-2 text-sm placeholder:text-ink-muted focus:border-edge focus:outline-none"
      />

      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((src, i) => (
            <div key={i} className="relative">
              <img
                src={src}
                alt={`pasted ${i + 1}`}
                className="h-20 w-20 rounded-lg border border-hairline object-cover"
              />
              <button
                type="button"
                onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}
                title="Remove"
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-hairline bg-page text-[11px] text-ink-2 hover:text-down"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) filesToDataUrls(e.target.files, addImg)
          e.target.value = ''
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy || !canWrite || (!text.trim() && images.length === 0)}
          title={canWrite ? undefined : CANNOT_WRITE_HINT}
          className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save day'}
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
        >
          ＋ Add screenshots
        </button>
        {err && <span className="text-xs text-down">{err}</span>}
        <Hint as="span">Then ask me to summarize it.</Hint>
      </div>
    </form>
  )
}

/** Editable summary block (the assistant fills it on request; you can edit it). */
function SummaryBlock({
  note,
  account,
  onSaved,
}: {
  note: DiscordNote
  account: Account
  onSaved: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.summary ?? '')
  const [busy, setBusy] = useState(false)
  const canWrite = useCanWrite()

  const save = async () => {
    setBusy(true)
    try {
      await patchDiscordNote(note.id, { summary: draft })
      setEditing(false)
      onSaved()
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <div className="rounded-lg border border-hairline bg-page/40 p-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="flex items-center gap-1 text-[12px] font-semibold uppercase tracking-wider text-ink-muted">
            Summary / insights
            {!!note.summary && (<InfoTip content="Written by the assistant when you ask (or type your own) — don't paste raw messages here; those go in the box at the top." />)}
          </span>
          <button
            type="button"
            onClick={() => {
              setDraft(note.summary ?? '')
              setEditing(true)
            }}
            className="cursor-pointer text-[12px] font-semibold text-ink-2 hover:text-ink"
          >
            {note.summary ? 'Edit' : '＋ Add'}
          </button>
        </div>
        {note.summary ? (
          renderSummary(note.summary, account)
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-ink-muted">
              No summary yet — ask me to read this day and I’ll write the key takeaways here.
            </p>
            <CopyPrompt text={`summarize the ${note.note_date} Discord`} />
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="rounded-lg border border-edge bg-page/40 p-3">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={6}
        className="w-full resize-y rounded-lg border border-hairline bg-page px-3 py-2 text-sm focus:border-edge focus:outline-none"
        placeholder="Key takeaways, calls, levels, sentiment…"
      />
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy || !canWrite}
          title={canWrite ? undefined : CANNOT_WRITE_HINT}
          className="cursor-pointer rounded-lg border border-edge px-3 py-1 text-xs font-semibold text-ink-2 hover:text-ink disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="cursor-pointer text-xs font-semibold text-ink-muted hover:text-ink"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

function NoteCard({
  note,
  account,
  held,
  defaultOpen = false,
  focused = false,
  onChanged,
}: {
  note: DiscordNote
  account: Account
  held: Set<string>
  defaultOpen?: boolean
  /** a deep link points here: open it (Insight scrolls to it) */
  focused?: boolean
  onChanged: () => void
}) {
  const [open, setOpen] = useCardOpen(`insight.discord.open.${note.id}`, defaultOpen)
  useEffect(() => {
    if (focused) setOpen(true)
  }, [focused, setOpen])
  const confirm = useConfirm()
  const [showRaw, setShowRaw] = useState(false)
  const h = note.highlights
  const owned = h.tickers.filter((t) => held.has(symOf(t)))

  return (
    <div id={`iv-d-${note.note_date}`} className="relative rounded-xl border border-hairline bg-surface">
      {isFreshDate(note.note_date, 0) && (
        <CornerBadge kind="new" title={`Today's digest (${note.note_date})`} />
      )}
      {/* Header (always visible) — collapse toggle + at-a-glance flags */}
      {/* the flags wrap inside their own group; the delete ✕ stays pinned
          top-right instead of dropping to a line of its own on a phone */}
      <div className="flex items-start gap-2 px-4 py-3 sm:px-5 sm:py-3.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="group flex items-center gap-2 text-sm font-semibold text-ink hover:text-ink"
        >
          {note.note_date}
          <ExpandIcon open={open} size="sm" className="ml-auto" />
        </button>
        {note.channel_label && <span className="text-xs text-ink-muted">{note.channel_label}</span>}
        <span className="text-xs text-ink-muted">· {h.lines} lines</span>
        {owned.length > 0 && (
          <span className="rounded-full border border-brand/50 bg-brand/10 px-2 py-px text-[11px] font-bold uppercase text-brand">
            ★ Holdings: {owned.join(', ')}
          </span>
        )}
        {h.key_points.length > 0 && (
          <span className="rounded-full border border-up/40 px-2 py-px text-[11px] font-semibold uppercase text-up">
            🥋 Sifu ×{h.key_points.length}
          </span>
        )}
        {note.summary && <span className="text-[11px] font-semibold uppercase text-ink-muted">✓ Summary</span>}
        </div>
        <button
          type="button"
          onClick={async () => {
            const ok = await confirm({
              title: 'Delete this day?',
              message: 'This Discord digest and its summary will be permanently removed. This cannot be undone.',
              confirmLabel: 'Delete',
              cancelLabel: 'Keep',
              tone: 'danger',
            })
            if (!ok) return
            await deleteDiscordNote(note.id).catch(() => {})
            onChanged()
          }}
          title="Delete this day"
          className="shrink-0 cursor-pointer rounded border border-edge px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted hover:text-down"
        >
          ✕
        </button>
      </div>

      <Collapse open={open}>
        <div className="space-y-3 border-t border-hairline px-5 py-4">
          {/* Position-aware "important" remark */}
          {owned.length > 0 && (
            <div className="rounded-lg border border-warn/40 bg-warn/5 px-3 py-2 text-sm text-ink-2">
              <span className="font-semibold text-warn">★ Important · </span>
              This day discusses a name you hold —{' '}
              {owned.map((t, i) => (
                <span key={t}>
                  {i > 0 && ', '}
                  <TickerLink code={withMarket(t)} account={account} className="font-semibold">
                    {displayCode(t)}
                  </TickerLink>
                </span>
              ))}
              . Worth a close read.
            </div>
          )}

          {/* Sifu (key author) points */}
          {h.key_points.length > 0 && (
            <div className="rounded-lg border border-up/30 bg-up/5 p-3">
              <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wider text-up">
                🥋 Sifu · Course Author — key points
              </p>
              <ul className="space-y-1.5 text-sm text-ink-2">
                {h.key_points.map((p, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-up/70" />
                    <span className="leading-snug">{p}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* No-AI highlights */}
          {(h.tickers.length > 0 || h.links.length > 0) && (
            <div className="space-y-2 border-y border-hairline py-3">
              {h.tickers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">Tickers</span>
                  {h.tickers.map((t) => {
                    const own = held.has(symOf(t))
                    return (
                      <TickerLink
                        key={t}
                        code={withMarket(t)}
                        account={account}
                        title={own ? 'You hold this · click to preview' : undefined}
                        className={`rounded border px-1.5 py-px text-[12px] font-semibold hover:text-ink ${
                          own ? 'border-brand/60 bg-brand/10 text-brand' : 'border-edge text-ink-2'
                        }`}
                      >
                        {own && '★ '}
                        {t}
                      </TickerLink>
                    )
                  })}
                </div>
              )}
              {h.links.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] font-semibold uppercase tracking-wider text-ink-muted">Links</span>
                  {h.links.map((l) => (
                    <a
                      key={l}
                      href={l}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="max-w-[16rem] truncate rounded border border-hairline bg-page/50 px-1.5 py-px text-[12px] text-blue-400 hover:underline"
                    >
                      {l.replace(/^https?:\/\//, '')}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Screenshots */}
          {note.images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {note.images.map((src) => (
                <a key={src} href={src} target="_blank" rel="noreferrer noopener">
                  <img
                    src={src}
                    alt="screenshot"
                    loading="lazy"
                    className="h-24 w-24 rounded-lg border border-hairline object-cover transition hover:opacity-90"
                  />
                </a>
              ))}
            </div>
          )}

          <SummaryBlock note={note} account={account} onSaved={onChanged} />

          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="group flex items-center gap-2 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            Pasted Messages
            <ExpandIcon open={showRaw} size="sm" className="ml-auto" />
          </button>
          <Collapse open={showRaw}>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-hairline bg-page/40 p-3 text-xs leading-relaxed text-ink-2">
              {note.raw_text}
            </pre>
</Collapse>
        </div>
</Collapse>
    </div>
  )
}

export function DiscordPage({
  account,
  embedded = false,
  focus,
}: {
  account: Account
  embedded?: boolean
  /** 'd-{note_date}' from a deep link (Daily Review's digest task) */
  focus?: string
}) {
  const [notes, setNotes] = useState<DiscordNote[] | null>(null)
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)

  const load = async () => {
    try {
      setNotes(await getDiscordNotes())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setNotes([])
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    getPositions(account)
      .then((ps) => setHeld(new Set(ps.filter((p) => p.qty).map((p) => symOf(p.code)))))
      .catch(() => {})
  }, [account])

  const loading = notes === null
  const count = useMemo(() => notes?.length ?? 0, [notes])
  // The last 7 days open (a day can hold several channels); older days behind
  // Show More.
  const firstN = useMemo(() => {
    const dates = [...new Set((notes ?? []).map((n) => n.note_date))].sort().reverse()
    const cutoff = dates[DAYS_FIRST - 1]
    return cutoff ? (notes ?? []).filter((n) => n.note_date >= cutoff).length : count
  }, [notes, count])
  const more = useShowMore(notes ?? [], firstN)
  const olderDays = useMemo(() => {
    const keep = new Set(more.shown.map((n) => n.note_date))
    return new Set((notes ?? []).map((n) => n.note_date).filter((d) => !keep.has(d))).size
  }, [notes, more.shown])
  const hasToday = useMemo(() => !!notes?.some((n) => n.note_date === today()), [notes])

  return (
    <div className="space-y-5">
      {!embedded && (
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            Discord Digest
            <InfoTip content="The app can't read your Discord (a server you don't administer — auto-reading it would break Discord's rules). Paste the day's messages (and screenshots) here; highlights are extracted automatically, and you ask me to write the summary. Messages from your Sifu (Course Author) are pulled out as key points, and any ticker you hold is flagged." />
          </h2>
          <Hint>
            Paste messages + screenshots, get instant highlights (tickers, Sifu’s key points, links),
            and ask me to summarize. Names you hold are flagged as important.
          </Hint>
        </div>
      )}

      {/* How to get a summary — copy the prompt and paste it to the assistant.
          Desktop-only: on a phone this is unusable chrome above the reading. */}
      <div className="hidden flex-wrap items-center gap-2 rounded-lg border border-hairline bg-page/40 px-3 py-2 text-xs text-ink-2 sm:flex">
        <span>💬 To get a summary, ask me in chat:</span>
        <code className="rounded bg-surface px-1.5 py-0.5 font-semibold text-ink">summarize today’s Discord</code>
        <CopyPrompt text="summarize today's Discord" label="📋 Copy" />
        <span className="text-ink-muted">— or use a day’s Copy button for a specific date.</span>
      </div>

      {showForm ? (
        <AddForm onAdded={load} onClose={() => setShowForm(false)} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
          >
            ＋ Add a day's messages
          </button>
          {!loading && !hasToday && (
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="cursor-pointer rounded-full border border-brand/50 bg-brand/10 px-2.5 py-1 text-[11px] font-semibold text-brand hover:opacity-90"
            >
              📌 Add today’s ({today()}) messages — not logged yet
            </button>
          )}
        </div>
      )}

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading ? (
        <SkeletonBar className="h-40 w-full" />
      ) : count === 0 ? (
        <p className="rounded-xl border border-hairline bg-surface px-4 py-10 text-center text-sm text-ink-muted">
          No days logged yet. Paste a channel’s messages above to start your digest.
        </p>
      ) : (
        <div className="space-y-3">
          {more.shown.map((n, i) => (
            <NoteCard
              key={n.id}
              note={n}
              account={account}
              held={held}
              defaultOpen={i === 0}
              focused={focus === `d-${n.note_date}`}
              onChanged={load}
            />
          ))}
          <ShowMoreButton
            extra={more.open ? more.extra : olderDays}
            open={more.open}
            onToggle={more.toggle}
            noun="days"
          />
        </div>
      )}
    </div>
  )
}
