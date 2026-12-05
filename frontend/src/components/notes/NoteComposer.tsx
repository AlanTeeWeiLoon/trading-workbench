import { useEffect, useRef, useState } from 'react'
import { addNote, patchNote } from '../../api/client'
import { useRecentValues } from '../../hooks/useRecentValues'
import { NOTE_MODULES, closeCapture, notesChanged, useCapture } from '../../lib/noteCapture'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { pushToast } from '../../lib/toast'
import type { NoteColor, NoteLevel } from '../../types'
import { Modal } from '../ui/Modal'
import { RecentInput } from '../ui/RecentInput'
import { SearchableSelect } from '../ui/SearchableSelect'

export const NOTE_COLORS: Record<NoteColor, { label: string; dot: string; card: string }> = {
  default: { label: 'Plain', dot: '#898781', card: 'border-hairline' },
  idea: { label: 'Idea', dot: '#a78bfa', card: 'border-[#a78bfa]/40' },
  warning: { label: 'Watch out', dot: '#fab219', card: 'border-warn/40' },
  bullish: { label: 'Bullish', dot: '#0ca30c', card: 'border-up/40' },
  bearish: { label: 'Bearish', dot: '#d03b3b', card: 'border-down/40' },
}

// Priority tag, independent of colour. Ordered low → important; `normal` is the
// default and stays visually quiet (no badge on the card).
export const NOTE_LEVELS: Record<NoteLevel, { label: string; icon: string; color: string }> = {
  low: { label: 'Low', icon: '▽', color: '#898781' },
  normal: { label: 'Normal', icon: '–', color: '#b8b7ad' },
  important: { label: 'Important', icon: '❗', color: '#fab219' },
}
export const NOTE_LEVEL_ORDER: NoteLevel[] = ['low', 'normal', 'important']

/** Read pasted / picked image files into base64 data URLs (same approach as the
 *  Discord paste box — the backend decodes them into note_media/). */
function filesToDataUrls(files: FileList | File[], add: (u: string) => void) {
  for (const f of Array.from(files)) {
    if (!f.type.startsWith('image/')) continue
    const reader = new FileReader()
    reader.onload = () => add(String(reader.result))
    reader.readAsDataURL(f)
  }
}

const parseTickers = (s: string) =>
  [...new Set(s.toUpperCase().split(/[\s,]+/).map((t) => t.replace(/^\$/, '')).filter(Boolean))]

/** The capture composer — one modal for both "new note" and "edit note",
 *  opened from anywhere via captureNote(). Rendered once at the App root. */
export function NoteComposer() {
  const draft = useCapture()
  const editing = draft?.note
  const [recentTitles, recordTitle] = useRecentValues('note-title')
  const [recentTickerSets, recordTickerSet] = useRecentValues('note-tickers')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [quote, setQuote] = useState('')
  // Optional structured extra, only for BACKTEST-filed notes: the run-settings
  // block copied from the Backtest page's "Copy settings" button.
  const [backtestSettings, setBacktestSettings] = useState('')
  const [tickerText, setTickerText] = useState('')
  // Which app module the note is filed under ("From …"). Defaults to the page
  // the capture came from, but the dropdown lets the user re-file it anywhere.
  const [source, setSource] = useState('')
  const [sourceHref, setSourceHref] = useState<string | null>(null)
  const [color, setColor] = useState<NoteColor>('default')
  const [level, setLevel] = useState<NoteLevel>('normal')
  const [images, setImages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const canWrite = useCanWrite()
  const [err, setErr] = useState<string | null>(null)
  // When closing a note with unsaved edits, we swap the footer for a "save
  // before you go?" prompt instead of silently discarding what was typed.
  const [confirmClose, setConfirmClose] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // Snapshot of the note as it was loaded, so we can tell whether it's dirty.
  const initial = useRef({ title: '', body: '', quote: '', tickerText: '', source: '', color: 'default', level: 'normal', images: '', backtestSettings: '' })

  // Load the draft whenever the composer opens (or switches note).
  useEffect(() => {
    if (!draft) return
    const n = draft.note
    const t = n?.title ?? draft.title ?? ''
    const b = n?.body ?? draft.body ?? ''
    const qt = n?.quote ?? draft.quote ?? ''
    const tk = (n?.tickers ?? draft.tickers ?? []).join(' ')
    const col = n?.color ?? draft.color ?? 'default'
    const lvl = n?.level ?? draft.level ?? 'normal'
    const imgs = n?.images ?? draft.images ?? []
    // Modules are stored uppercase (like tickers) so the Notes page can filter
    // on them; normalise the capture default too, e.g. "Backtest" → "BACKTEST".
    const src = (n?.source_label ?? draft.sourceLabel ?? '').toUpperCase()
    const srcHref = n?.source_href ?? draft.sourceHref ?? null
    const bts = n?.backtest_settings ?? draft.backtestSettings ?? ''
    setTitle(t)
    setBody(b)
    setQuote(qt)
    setTickerText(tk)
    setSource(src)
    setSourceHref(srcHref)
    setColor(col)
    setLevel(lvl)
    setImages(imgs)
    setBacktestSettings(bts)
    setErr(null)
    setConfirmClose(false)
    initial.current = { title: t, body: b, quote: qt, tickerText: tk, source: src, color: col, level: lvl, images: imgs.join('|'), backtestSettings: bts }
    // Focus the comment box: the quote is already captured, so the user's next
    // action is always "say something about it".
    setTimeout(() => bodyRef.current?.focus(), 60)
  }, [draft])

  if (!draft) return null

  // Has the user changed anything since the composer opened?
  const dirty =
    title !== initial.current.title ||
    body !== initial.current.body ||
    quote !== initial.current.quote ||
    tickerText !== initial.current.tickerText ||
    source !== initial.current.source ||
    color !== initial.current.color ||
    level !== initial.current.level ||
    images.join('|') !== initial.current.images ||
    backtestSettings !== initial.current.backtestSettings

  // Guarded close: prompt to save if there are unsaved edits, else close.
  const requestClose = () => (dirty ? setConfirmClose(true) : closeCapture())

  const addImg = (u: string) => setImages((cur) => [...cur, u])
  const onPaste = (e: React.ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData?.items ?? [])
      .filter((it) => it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => f != null)
    if (imgs.length) {
      e.preventDefault() // don't dump binary into the textarea
      filesToDataUrls(imgs, addImg)
    }
  }

  // Only BACKTEST-filed notes carry the settings block; anything else drops it.
  const isBacktest = source === 'BACKTEST'

  const save = async () => {
    if (!body.trim() && !quote.trim() && !title.trim() && images.length === 0 && !(isBacktest && backtestSettings.trim())) return
    setBusy(true)
    setErr(null)
    const tickers = parseTickers(tickerText)
    recordTitle(title)
    recordTickerSet(tickers.join(' '))
    const payload = {
      title: title.trim() || null,
      body: body.trim(),
      quote: quote.trim() || null,
      tickers,
      images,
      color,
      level,
      source_label: source.trim().toUpperCase() || null,
      source_href: sourceHref,
      // Kept only while the note is filed under BACKTEST; cleared otherwise so a
      // re-filed note doesn't hang on to a stale settings block.
      backtest_settings: isBacktest ? backtestSettings.trim() || null : null,
    }
    try {
      if (editing) await patchNote(editing.id, payload)
      else await addNote(payload)
      notesChanged()
      closeCapture()
      pushToast(editing ? 'Note updated' : 'Saved to Notes', {
        tone: 'success',
        href: '#/notes',
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Ctrl/Cmd+Enter saves — the composer is a keyboard-first capture tool.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void save()
    }
  }

  return (
    <Modal
      open
      onClose={requestClose}
      title={editing ? 'Edit note' : 'New note'}
      width="max-w-2xl"
    >
      <div className="space-y-3" onKeyDown={onKeyDown}>
        {quote && (
          <div className="rounded-lg border-l-2 border-[#a78bfa] bg-[#a78bfa]/5 py-2 pl-3 pr-2">
            <textarea
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              rows={Math.min(6, Math.max(2, Math.ceil(quote.length / 90)))}
              aria-label="Captured text"
              className="w-full resize-y bg-transparent text-sm italic leading-relaxed text-ink-2 focus:outline-none"
            />
          </div>
        )}

        <RecentInput
          recents={recentTitles}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (optional)"
          className="w-full rounded-lg border border-hairline bg-page px-3 py-2 text-sm font-semibold placeholder:font-normal placeholder:text-ink-muted"
        />

        <textarea
          ref={bodyRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onPaste={onPaste}
          rows={5}
          placeholder="Your note… paste screenshots straight in (Ctrl/⌘-V)."
          className="w-full resize-y rounded-lg border border-hairline bg-page px-3 py-2 text-sm leading-relaxed placeholder:text-ink-muted"
        />

        {/* Optional Backtest settings — appears only when the note is filed under
            BACKTEST. Paste the block from the Backtest page's "Copy settings"
            button so the note can reproduce/verify the exact run. */}
        {isBacktest && (
          <div className="space-y-1.5 rounded-lg border border-warn/30 bg-warn/5 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-warn">
              <span aria-hidden>▶</span> Backtest Settings
              <span className="font-normal normal-case tracking-normal text-ink-muted">(optional)</span>
            </div>
            <textarea
              value={backtestSettings}
              onChange={(e) => setBacktestSettings(e.target.value)}
              rows={4}
              placeholder={'Paste the run settings here (from the Backtest page → “⧉ Copy settings”).'}
              className="w-full resize-y rounded-md border border-hairline bg-page px-2.5 py-2 font-mono text-xs leading-relaxed text-ink-2 placeholder:font-sans placeholder:text-ink-muted"
            />
          </div>
        )}

        {images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {images.map((src, i) => (
              <div key={i} className="group relative">
                <img
                  src={src}
                  alt={`attachment ${i + 1}`}
                  className="h-24 w-auto rounded-lg border border-hairline object-cover"
                />
                <button
                  type="button"
                  onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}
                  title="Remove"
                  className="absolute right-1 top-1 cursor-pointer rounded bg-black/70 px-1.5 text-xs text-white opacity-0 transition group-hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {/* Which module the note is filed under. Defaults to the capture
              source; the current label is kept as an option even when it isn't
              a standard module (e.g. a "Stock · MU" capture) so it's not lost. */}
          <label className="flex items-center gap-1.5 text-xs text-ink-muted">
            <span>From</span>
            <SearchableSelect
              value={source}
              onChange={(label) => {
                setSource(label)
                const m = NOTE_MODULES.find((x) => x.label === label)
                // A picked module carries its canonical route; keep the original
                // href for a non-module source, and clear it for "(none)".
                setSourceHref(m ? m.href : label ? sourceHref : null)
              }}
              searchable={false}
              emptyLabel="(none)"
              title="File this note under an app module"
              options={[
                ...(source && !NOTE_MODULES.some((m) => m.label === source)
                  ? [{ value: source, label: source }]
                  : []),
                ...NOTE_MODULES.map((m) => ({ value: m.label, label: m.label })),
              ]}
              buttonClassName="rounded-lg border border-hairline bg-page px-2 py-1.5 text-sm text-ink-2"
            />
          </label>
          <RecentInput
            recents={recentTickerSets}
            value={tickerText}
            onChange={(e) => setTickerText(e.target.value)}
            placeholder="Tickers e.g. NVDA MU"
            title="Space-separated. Left blank, they're detected from the text."
            className="w-52 rounded-lg border border-hairline bg-page px-2.5 py-1.5 text-sm uppercase placeholder:normal-case placeholder:text-ink-muted"
          />
          {/* Priority tag — a small segmented control, independent of colour. */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-hairline p-0.5">
            {NOTE_LEVEL_ORDER.map((lv) => {
              const m = NOTE_LEVELS[lv]
              const on = level === lv
              return (
                <button
                  key={lv}
                  type="button"
                  onClick={() => setLevel(lv)}
                  aria-pressed={on}
                  title={`Priority: ${m.label}`}
                  className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wide transition ${
                    on ? '' : 'text-ink-muted hover:text-ink-2'
                  }`}
                  style={on ? { backgroundColor: `${m.color}22`, color: m.color } : undefined}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1">
            {(Object.keys(NOTE_COLORS) as NoteColor[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-pressed={color === c}
                title={NOTE_COLORS[c].label}
                className={`h-6 w-6 cursor-pointer rounded-full border-2 transition ${
                  color === c ? 'border-ink' : 'border-transparent hover:border-edge'
                }`}
              >
                <span
                  className="mx-auto block h-3.5 w-3.5 rounded-full"
                  style={{ backgroundColor: NOTE_COLORS[c].dot }}
                />
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => e.target.files && filesToDataUrls(e.target.files, addImg)}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="cursor-pointer rounded-lg border border-edge px-2.5 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            🖼 Add image
          </button>
        </div>

        {err && <p className="text-xs text-down">{err}</p>}

        {confirmClose ? (
          // Unsaved-changes guard — reached only when the note is dirty and the
          // user tried to close. Nothing is discarded without this choice.
          <div className="flex flex-col gap-2 border-t border-warn/40 bg-warn/5 -mx-5 -mb-5 px-5 py-3 sm:flex-row sm:items-center">
            <span className="mr-auto text-sm font-medium text-ink">
              You have unsaved changes. Save this note before closing?
            </span>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClose(false)}
                className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm text-ink-2 hover:text-ink"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={closeCapture}
                className="cursor-pointer rounded-lg border border-down/50 px-3 py-1.5 text-sm font-semibold text-down hover:bg-down/10"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={save}
                disabled={busy || !canWrite}
                title={canWrite ? undefined : CANNOT_WRITE_HINT}
                className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90 disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Save & close'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
            <span className="mr-auto text-[11px] text-ink-muted">Ctrl/⌘ + Enter to save</span>
            <button
              type="button"
              onClick={requestClose}
              className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm text-ink-2 hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy || !canWrite}
              title={canWrite ? undefined : CANNOT_WRITE_HINT}
              className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Save note'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
