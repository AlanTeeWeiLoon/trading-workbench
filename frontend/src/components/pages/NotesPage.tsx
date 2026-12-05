import { useEffect, useMemo, useState } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { deleteNote, exportNotes, getNoteShareStatus, getNotes, patchNote } from '../../api/client'
import { captureNote, duplicateNote, notesChanged, useNotesVersion } from '../../lib/noteCapture'
import { isFreshDate } from '../../lib/freshness'
import type { Account, Note, NoteColor, NoteLevel } from '../../types'
import { CornerBadge } from '../ui/FreshBadge'
import { NOTE_COLORS, NOTE_LEVELS, NOTE_LEVEL_ORDER } from '../notes/NoteComposer'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { Hint } from '../ui/Hint'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { useConfirm } from '../ui/ConfirmDialog'
import { SearchableSelect } from '../ui/SearchableSelect'
import { useScrollLock } from '../../hooks/useScrollLock'

const when = (iso: string) => {
  const d = new Date(iso)
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** A single-select filter as a compact dropdown: it shows the chosen value (or
 *  "All …") instead of laying every option out as a chip row. Hidden entirely
 *  when there's nothing to choose from. Highlights when a filter is active. */
function FilterSelect<T extends string>({
  allLabel,
  value,
  onChange,
  options,
}: {
  allLabel: string
  value: T | null
  onChange: (v: T | null) => void
  options: { value: T; label: string; count?: number }[]
}) {
  if (options.length === 0) return null
  return (
    <SearchableSelect
      value={value ?? ''}
      onChange={(v) => onChange((v || null) as T | null)}
      searchable={false}
      emptyLabel={allLabel}
      title={allLabel}
      options={options.map((o) => ({
        value: o.value,
        label: `${o.label}${o.count != null ? ` (${o.count})` : ''}`,
      }))}
      buttonClassName={`rounded-lg border bg-page px-2.5 py-1.5 text-sm ${
        value ? 'border-brand text-brand' : 'border-hairline text-ink-2'
      }`}
    />
  )
}

function NoteCard({
  note,
  account,
  onChanged,
  onZoom,
}: {
  note: Note
  account: Account
  onChanged: () => void
  onZoom: (src: string) => void
}) {
  const c = NOTE_COLORS[note.color] ?? NOTE_COLORS.default
  const confirm = useConfirm()
  const canWrite = useCanWrite()
  const togglePin = async () => {
    await patchNote(note.id, { pinned: !note.pinned }).catch(() => {})
    onChanged()
  }
  const remove = async () => {
    const ok = await confirm({
      title: 'Delete this note?',
      message: 'This note will be permanently removed. This cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    await deleteNote(note.id).catch(() => {})
    onChanged()
  }
  return (
    <article
      style={{ borderLeftColor: c.dot }}
      className={`group relative flex break-inside-avoid flex-col gap-2.5 rounded-2xl border border-l-[3px] ${c.card} bg-surface p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-edge hover:shadow-xl hover:shadow-black/30`}
    >
      {isFreshDate(note.created_at, 0) && <CornerBadge kind="new" title="Added today" />}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {(note.title || note.level !== 'normal') && (
            <div className="flex items-center gap-2">
              {note.title ? (
                <h3 className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-ink">{note.title}</h3>
              ) : (
                <span className="flex-1" />
              )}
              {note.level !== 'normal' && (
                <span
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                  style={{ backgroundColor: `${NOTE_LEVELS[note.level].color}22`, color: NOTE_LEVELS[note.level].color }}
                  title={`Priority: ${NOTE_LEVELS[note.level].label}`}
                >
                  {NOTE_LEVELS[note.level].icon} {NOTE_LEVELS[note.level].label}
                </span>
              )}
            </div>
          )}
          <p className="text-[11px] text-ink-muted">
            {when(note.created_at)}
            {note.source_label && (
              <>
                {' · '}
                {note.source_href ? (
                  <a href={note.source_href} className="uppercase tracking-wide hover:underline">
                    {note.source_label}
                  </a>
                ) : (
                  <span className="uppercase tracking-wide">{note.source_label}</span>
                )}
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={togglePin}
            title={note.pinned ? 'Unpin' : 'Pin to the top'}
            className={`cursor-pointer rounded px-1 text-sm transition ${
              note.pinned ? 'text-brand' : 'text-ink-muted opacity-0 group-hover:opacity-100 hover:text-ink'
            }`}
          >
            {note.pinned ? '★' : '☆'}
          </button>
          <button
            type="button"
            onClick={() => captureNote({ note })}
            title="Edit"
            className="cursor-pointer rounded px-1 text-xs text-ink-muted opacity-0 transition group-hover:opacity-100 hover:text-ink"
          >
            ✎
          </button>
          <button
            type="button"
            onClick={() => duplicateNote(note)}
            title="Duplicate — opens a new note pre-filled with this one's template and content"
            className="cursor-pointer rounded px-1 text-xs text-ink-muted opacity-0 transition group-hover:opacity-100 hover:text-ink"
          >
            ⧉
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={!canWrite}
            title={canWrite ? 'Delete' : CANNOT_WRITE_HINT}
            className="cursor-pointer rounded px-1 text-xs text-ink-muted opacity-0 transition group-hover:opacity-100 hover:text-down"
          >
            🗑
          </button>
        </div>
      </div>

      {note.quote && (
        <blockquote className="border-l-2 border-[#a78bfa]/70 pl-3 text-sm italic read-body">
          {note.quote}
        </blockquote>
      )}

      {note.body && (
        <p className="whitespace-pre-wrap text-sm read-body">{note.body}</p>
      )}

      {note.backtest_settings && (
        <div className="rounded-lg border border-warn/30 bg-warn/5 p-2.5">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-warn">Backtest Settings</div>
          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink-2">
            {note.backtest_settings}
          </pre>
        </div>
      )}

      {note.images.length > 0 && (
        <div className={`grid gap-1.5 ${note.images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {note.images.map((src, i) => {
            const single = note.images.length === 1
            // Odd count > 1: the first image spans the full width as a hero, so
            // the gallery never leaves a lonely half-width tile at the top.
            const hero = !single && note.images.length % 2 === 1 && i === 0
            return (
              <button
                key={src}
                type="button"
                onClick={() => onZoom(src)}
                title="Click to enlarge"
                className={`group/img relative block cursor-zoom-in overflow-hidden rounded-xl border border-hairline bg-page transition hover:border-edge ${
                  hero ? 'col-span-2' : ''
                }`}
              >
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  className={`w-full transition duration-200 group-hover/img:brightness-110 ${
                    // A single screenshot shows in full (uncropped) at a generous
                    // size; multiples become tidy cover-cropped tiles you click to
                    // open full-screen.
                    single
                      ? 'max-h-[30rem] object-contain'
                      : hero
                        ? 'aspect-[16/9] object-cover'
                        : 'aspect-square object-cover'
                  }`}
                />
              </button>
            )
          })}
        </div>
      )}

      {note.tickers.length > 0 && (
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {note.tickers.map((t) => (
            <TickerLink
              key={t}
              code={t}
              account={account}
              className="rounded-full border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 transition-colors hover:border-ink-muted hover:text-ink"
            >
              {t}
            </TickerLink>
          ))}
        </div>
      )}
    </article>
  )
}

/** Notes — everything the user chose to keep, from any page. Capture happens
 *  inline (highlight text anywhere → "Add to note"); this page is where they
 *  are searched, pinned, edited and revisited. */
export function NotesPage({ account }: { account: Account }) {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [ticker, setTicker] = useState<string | null>(null)
  const [module, setModule] = useState<string | null>(null)
  const [level, setLevel] = useState<NoteLevel | null>(null)
  const [color, setColor] = useState<NoteColor | null>(null)
  const [zoom, setZoom] = useState<string | null>(null)
  useScrollLock(zoom != null) // freeze the page behind the image lightbox
  const version = useNotesVersion() // re-load after a save from the composer
  const [exportReady, setExportReady] = useState(false)
  const [exportDir, setExportDir] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportMsg, setExportMsg] = useState<string | null>(null)

  const load = async () => {
    try {
      setNotes(await getNotes())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setNotes([])
    }
  }
  useEffect(() => {
    void load()
  }, [version])
  useEffect(() => {
    void getNoteShareStatus()
      .then((s) => {
        setExportReady(s.export_ready)
        setExportDir(s.export_dir)
      })
      .catch(() => setExportReady(false))
  }, [])

  const runExport = async () => {
    setExporting(true)
    setExportMsg(null)
    try {
      const r = await exportNotes()
      setExportMsg(`Exported ${r.written} note${r.written === 1 ? '' : 's'} to ${r.dir}`)
    } catch (e) {
      setExportMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }

  // Filtering is client-side: the archive is personal-sized, and this keeps
  // typing instant with no request per keystroke.
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (notes ?? []).filter((n) => {
      if (ticker && !n.tickers.includes(ticker)) return false
      if (module && (n.source_label ?? '').toUpperCase() !== module) return false
      if (level && n.level !== level) return false
      if (color && n.color !== color) return false
      if (!needle) return true
      return (
        (n.title ?? '').toLowerCase().includes(needle) ||
        n.body.toLowerCase().includes(needle) ||
        (n.quote ?? '').toLowerCase().includes(needle) ||
        (n.backtest_settings ?? '').toLowerCase().includes(needle) ||
        n.tickers.some((t) => t.toLowerCase().includes(needle))
      )
    })
  }, [notes, q, ticker, module, level, color])

  const allTickers = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of notes ?? []) for (const t of n.tickers) counts.set(t, (counts.get(t) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
  }, [notes])

  const allModules = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of notes ?? []) {
      const m = (n.source_label ?? '').toUpperCase()
      if (m) counts.set(m, (counts.get(m) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [notes])

  // Present levels (in fixed low→important order) and colours, each with a count,
  // so the filter chips only show tags actually in use.
  const levelCounts = useMemo(() => {
    const counts = new Map<NoteLevel, number>()
    for (const n of notes ?? []) counts.set(n.level, (counts.get(n.level) ?? 0) + 1)
    return NOTE_LEVEL_ORDER.filter((lv) => counts.has(lv)).map((lv) => [lv, counts.get(lv)!] as const)
  }, [notes])

  const colorCounts = useMemo(() => {
    const counts = new Map<NoteColor, number>()
    for (const n of notes ?? []) counts.set(n.color, (counts.get(n.color) ?? 0) + 1)
    return (Object.keys(NOTE_COLORS) as NoteColor[])
      .filter((c) => counts.has(c))
      .map((c) => [c, counts.get(c)!] as const)
  }, [notes])

  const loading = notes === null

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <PageIcon name="notes" size="sm" />
            Notes
            <InfoTip
              side="bottom"
              content="Your own scratchpad. Highlight any text anywhere in the app — a news headline, an Insight summary, a Discord line — and click “Add to note”: the quote and the page it came from are kept with it. You can paste screenshots straight into a note, tag it with tickers, colour it, and pin the ones that matter."
            />
          </h2>
          <Hint>
            Anything worth keeping — highlight text anywhere in the app to capture it, or write one
            from scratch. Paste screenshots straight in.
          </Hint>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void runExport()}
                disabled={!exportReady || exporting}
                className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                {exporting ? 'Exporting…' : 'Export'}
              </button>
              <InfoTip
                content={
                  exportReady
                    ? `Writes every note as Markdown + images into ${exportDir}. Safe to re-run — it overwrites the same files rather than piling up duplicates.`
                    : 'Off. Set NOTE_EXPORT_DIR in backend/.env to a folder OneDrive or Google Drive already syncs, then restart the backend.'
                }
              />
            </span>
            <button
              type="button"
              onClick={() => captureNote()}
              className="cursor-pointer rounded-lg bg-brand px-4 py-1.5 text-sm font-bold text-on-brand hover:opacity-90"
            >
              ＋ New note
            </button>
          </div>
          {exportMsg && <span className="text-xs text-ink-muted">{exportMsg}</span>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search notes…"
          className="w-64 rounded-lg border border-hairline bg-page px-3 py-1.5 text-sm placeholder:text-ink-muted"
        />
        {/* Single-select filters collapse to a dropdown that shows only the
            chosen value (there's no multi-select, so a full chip row is noise). */}
        <FilterSelect
          allLabel="All Tickers"
          value={ticker}
          onChange={setTicker}
          options={allTickers.map(([t, n]) => ({ value: t, label: t, count: n }))}
        />
        <FilterSelect
          allLabel="All Sources"
          value={module}
          onChange={setModule}
          options={allModules.map(([m, n]) => ({ value: m, label: m, count: n }))}
        />
        <FilterSelect
          allLabel="All Levels"
          value={level}
          onChange={setLevel}
          options={levelCounts.map(([lv, n]) => ({ value: lv, label: NOTE_LEVELS[lv].label, count: n }))}
        />
        <FilterSelect
          allLabel="All Colours"
          value={color}
          onChange={setColor}
          options={colorCounts.map(([c, n]) => ({ value: c, label: NOTE_COLORS[c].label, count: n }))}
        />
        {(q || ticker || module || level || color) && (
          <button
            type="button"
            onClick={() => {
              setQ('')
              setTicker(null)
              setModule(null)
              setLevel(null)
              setColor(null)
            }}
            className="cursor-pointer text-xs text-ink-muted hover:text-ink"
          >
            Clear
          </button>
        )}
        <span className="ml-auto text-xs text-ink-muted">
          {loading ? '' : `${shown.length} note${shown.length === 1 ? '' : 's'}`}
        </span>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SkeletonBar className="h-40 w-full" />
          <SkeletonBar className="h-40 w-full" />
          <SkeletonBar className="h-40 w-full" />
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-edge bg-surface/50 px-6 py-14 text-center">
          <p className="text-sm font-medium text-ink-2">
            {notes && notes.length > 0 ? 'No notes match that filter.' : 'No notes yet.'}
          </p>
          <Hint className="mx-auto mt-1 max-w-md leading-relaxed">
            Highlight a sentence in a news story or an Insight summary and click{' '}
            <span className="font-semibold text-[#a78bfa]">✎ Add to note</span> — it's kept here with
            a link back to where it came from. Screenshots can be pasted straight into a note.
          </Hint>
        </div>
      ) : (
        // Masonry columns: notes are wildly different heights, and this avoids
        // the ragged gaps a fixed grid would leave.
        <div className="columns-1 gap-4 sm:columns-2 lg:columns-3 [&>*]:mb-4">
          {shown.map((n) => (
            <NoteCard
              key={n.id}
              note={n}
              account={account}
              onChanged={notesChanged}
              onZoom={setZoom}
            />
          ))}
        </div>
      )}

      {zoom && (
        <div
          className="fixed inset-0 z-[60] flex cursor-zoom-out items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setZoom(null)}
        >
          <img
            src={zoom}
            alt=""
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  )
}
