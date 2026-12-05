import { LEARN_PROGRESS_SLOT, ReadingProgressCard, TabReadCount } from '../learn/ReadProgress'
import { LearnSearchBox } from '../learn/SearchBox'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { PageIcon } from '../ui/PageIcon'
import { deleteLesson, getLesson, getLessons } from '../../api/client'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import { usePolling } from '../../hooks/usePolling'
import { useLocalState } from '../../hooks/usePersistentState'
import { useScrollMemory } from '../../hooks/useScrollMemory'
import { previousPage } from '../../hooks/useHashRoute'
import { displayCode } from '../../lib/format'
import { printLesson } from '../../lib/lessonPdf'
import type {
  Account,
  Lesson,
  LessonFramework,
  LessonPrinciple,
  LessonStockIdea,
  LessonStat,
  LessonJourneyStep,
} from '../../types'
import { TickerLink } from '../ui/TickerLink'
import { SkeletonBar } from '../ui/Skeleton'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills } from '../ui/FilterPills'
import { useConfirm } from '../ui/ConfirmDialog'
import { MermaidDiagram } from '../learn/MermaidDiagram'
import { LessonChartView } from '../learn/LessonChartView'
import { FormulaCards, LessonQuiz, LessonTableView } from '../learn/CourseBlocks'
import { PatternGrid, PatternDetail, BounceShapeDetail } from './PatternsPage'
import { IndicatorGrid, IndicatorDetail } from './IndicatorsPage'
import { TermGrid, TermDetail } from '../learn/TermsGuide'
import { LessonArtwork, artForLesson } from '../learn/LessonArtwork'
import {
  estimateReadSeconds,
  useLessonProgressMap,
  useReadingTracker,
  type LessonProgress,
} from '../../lib/lessonProgress'
import { BackLink } from '../ui/BackLink'
import { highlightRegex, searchLessons, type LessonHit } from '../../lib/lessonSearch'
import { ExpandIcon, TOGGLE_PILL } from '../ui/Disclosure'
import { GoLink } from '../ui/GoLink'

const ACCENT = '#46b3a3' // the Learn module's identity colour

// ---- page shell --------------------------------------------------------------

// The Learn module is a resource-typed library. Each entry is one tab; adding a
// future resource (playbooks, a glossary…) is a one-line addition here plus the
// component that renders it. Tabs are URL-driven (`#/learn`, `#/learn/patterns`)
// so they deep-link and the back button works.
type ResourceKey = 'videos' | 'patterns' | 'indicators' | 'terms'
const RESOURCES: { key: ResourceKey; label: string; icon: string; href: string }[] = [
  { key: 'videos', label: 'Video Lessons', icon: '🎬', href: '#/learn' },
  { key: 'patterns', label: 'Patterns', icon: '🕯️', href: '#/learn/patterns' },
  { key: 'indicators', label: 'Indicators', icon: '📊', href: '#/learn/indicators' },
  { key: 'terms', label: 'Financial Terms', icon: '📖', href: '#/learn/terms' },
]

export function LearnPage({
  account,
  lessonId,
  section,
  family,
  patternKey,
  indicatorKey,
  termKey,
}: {
  account: Account
  lessonId?: number
  section?: 'patterns' | 'indicators' | 'terms'
  family?: 'candlestick' | 'bounce'
  patternKey?: string
  indicatorKey?: string
  termKey?: string
}) {
  // Detail views render full-width, without the library chrome.
  if (lessonId != null) return <LessonDetail id={lessonId} account={account} />
  if (section === 'indicators' && indicatorKey) return <IndicatorDetail indicatorKey={indicatorKey} />
  if (section === 'terms' && termKey) return <TermDetail termKey={termKey} />
  if (section === 'patterns' && patternKey)
    return family === 'bounce' ? (
      <BounceShapeDetail shapeKey={patternKey} />
    ) : (
      <PatternDetail patternKey={patternKey} />
    )
  const active: ResourceKey =
    section === 'patterns' ? 'patterns' : section === 'indicators' ? 'indicators' : section === 'terms' ? 'terms' : 'videos'
  return <LearnLibrary account={account} active={active} />
}

// ---- library shell (tabs) ----------------------------------------------------

function LearnLibrary({ account, active }: { account: Account; active: ResourceKey }) {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PageIcon name="learn" size="sm" />
          Learn
        </h2>
        <p className="text-[12.5px] text-ink-muted">Your reference library - evergreen lessons, not daily signals.</p>
      </header>

      <div className="flex items-center gap-2 shadow-[inset_0_-1px_0_var(--color-hairline)]">
      <nav className="-mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {RESOURCES.map((r) => (
          <a
            key={r.key}
            href={r.href}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold transition ${
              active === r.key
                ? 'text-ink'
                : 'border-transparent text-ink-muted hover:text-ink-2'
            }`}
            style={active === r.key ? { borderColor: ACCENT } : undefined}
          >
            <span aria-hidden>{r.icon}</span> {r.label}
          </a>
        ))}
      </nav>
        {/* the active tab's read progress (TabReadCount portals into it) */}
        <div id={LEARN_PROGRESS_SLOT} className="shrink-0 pb-1" />
      </div>

      {active === 'videos' ? (
        <LessonGrid account={account} />
      ) : active === 'patterns' ? (
        <PatternGrid />
      ) : active === 'terms' ? (
        <TermGrid />
      ) : (
        <IndicatorGrid />
      )}
    </div>
  )
}

// ---- video lessons grid ------------------------------------------------------

// Sections are shown in this order; anything else (incl. uncategorised older
// lessons) falls into "More" at the end.
// One category list for every educator, so the All view shelves Course Author,
// Mentor and Cafe lessons together. New lessons pick one of these.
const CATEGORY_ORDER = [
  'Methodology',
  'Market Foundations',
  'Fundamentals & Valuation',
  'Market Outlook & Macro',
  'Indicators',
  'Price Action & Candlesticks',
  'Risk & Trade Management',
  'Options & Income',
  'Psychology & Mindset',
  'Tools & Screeners',
  'Case Studies',
]

type LessonSort = 'category' | 'added' | 'published'

function groupByCategory(list: Lesson[]): [string, Lesson[]][] {
  const buckets = new Map<string, Lesson[]>()
  for (const l of list) {
    const c = l.content.category?.trim() || 'More'
    ;(buckets.get(c) ?? buckets.set(c, []).get(c)!).push(l)
  }
  // a course's lessons read in course order (Lesson 1, 2, …), not by date
  for (const rows of buckets.values()) {
    if (rows.some((l) => l.content.order != null))
      rows.sort((a, b) => (a.content.order ?? 999) - (b.content.order ?? 999))
  }
  const ordered: [string, Lesson[]][] = []
  for (const c of CATEGORY_ORDER) {
    const rows = buckets.get(c)
    if (rows) {
      ordered.push([c, rows])
      buckets.delete(c)
    }
  }
  const rest = [...buckets.entries()].sort((a, b) =>
    a[0] === 'More' ? 1 : b[0] === 'More' ? -1 : a[0].localeCompare(b[0]),
  )
  return [...ordered, ...rest]
}

function LessonGrid({ account }: { account: Account }) {
  const lessons = usePolling(getLessons, 300_000)
  // the filters survive opening a lesson and coming back (and a reload)
  const [picked, setSource] = useLocalState<string>('learn.source', 'all')
  // the search survives opening a lesson and coming back
  const [query, setQuery] = useLocalState<string>('learn.query', '')
  useScrollMemory('learn:videos')

  const all = lessons.data ?? []
  const sources = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of all) m.set(l.source, (m.get(l.source) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [all])
  // a remembered source that no longer has lessons falls back to All
  const source = picked !== 'all' && all.length && !sources.some(([s]) => s === picked) ? 'all' : picked

  const bySource = source === 'all' ? all : all.filter((l) => l.source === source)
  // A source with a course (the course author's QMI decks) gets sub-tabs: its videos
  // vs each course, so the course reads as its own shelf.
  const courses = useMemo(
    () => (source === 'all' ? [] : [...new Set(bySource.map((l) => l.content.course).filter(Boolean) as string[])]),
    [bySource, source],
  )
  const [shelf, setShelf] = useLocalState<string>('learn.shelf', 'videos')
  const [openShelves, setOpenShelves] = useLocalState<string[]>('learn.openShelves', [])
  const activeShelf = courses.length && (shelf === 'videos' || courses.includes(shelf)) ? shelf : 'videos'
  const visible = !courses.length
    ? bySource
    : activeShelf === 'videos'
      ? bySource.filter((l) => !l.content.course)
      : bySource.filter((l) => l.content.course === activeShelf)
  const hits = useMemo(() => searchLessons(bySource, query), [bySource, query])
  const searching = query.trim().length > 0
  const featured = visible.filter((l) => l.content.featured)
  const allGroups = groupByCategory(visible.filter((l) => !l.content.featured))
  // Category filter: one shelf at a time (All = every shelf)
  const [catPick, setCatPick] = useLocalState<string>('learn.category', 'all')
  const cat = catPick !== 'all' && !allGroups.some(([c]) => c === catPick) ? 'all' : catPick
  const groups = cat === 'all' ? allGroups : allGroups.filter(([c]) => c === cat)
  // Sort: the category shelves (default), or one flat grid newest first, by
  // when the lesson was added here or when the video came out. A course reads
  // in lesson order, so it keeps its shelves.
  const [sortPick, setSort] = useLocalState<LessonSort>('learn.sort', 'category')
  // an ordered course (QMI) reads in lesson order; an unordered shelf (a
  // channel like Profit Academy) sorts like the videos
  const inCourse = courses.length > 0 && activeShelf !== 'videos' && visible.some((l) => l.content.order != null)
  const sort: LessonSort = inCourse ? 'category' : sortPick
  const flat = useMemo(() => {
    if (sort === 'category') return []
    const key = (l: Lesson) => (sort === 'added' ? l.created_at : l.published || l.created_at) || ''
    const rows = cat === 'all' ? visible : visible.filter((l) => (l.content.category?.trim() || 'More') === cat)
    return [...rows].sort((a, b) => key(b).localeCompare(key(a)) || b.id - a.id)
  }, [sort, cat, visible])

  return (
    <div className="space-y-6">
      {lessons.error && <ErrorNote onRetry={lessons.refresh}>{lessons.error}</ErrorNote>}

      {/* One toolbar row: search, the two filters, reading progress. On a
          phone the search takes its own line and the rest wrap under it. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
          <LearnSearchBox value={query} onChange={setQuery} count={searching ? hits.length : null} placeholder="Search lessons: ROE, moat, 加码…" label="Search lessons" />
        </div>
        {/* One educator per option — a dropdown, so it never grows the row. */}
        {sources.length > 1 && (
          <span className="min-w-0 basis-[calc(50%-0.25rem)] md:basis-auto md:flex-none">
          <FilterPills
            label="Source"
            value={source}
            onChange={setSource}
            tone="accent"
            dropdown
            phoneLabel={false}
            options={[
              { value: 'all', label: 'All Sources', count: all.length },
              ...sources.map(([s, n]) => ({ value: s, label: s, count: n })),
            ]}
          />
          </span>
        )}
        {allGroups.length > 1 && !searching && (
          <span className="min-w-0 basis-[calc(50%-0.25rem)] md:basis-auto md:flex-none">
          <FilterPills
            label="Category"
            value={cat}
            onChange={setCatPick}
            dropdown
            phoneLabel={false}
            options={[
              { value: 'all', label: 'All Categories', count: allGroups.reduce((n, [, r]) => n + r.length, 0) },
              ...allGroups.map(([c, r]) => ({ value: c, label: c, count: r.length })),
            ]}
          />
          </span>
        )}
        {!searching && !inCourse && visible.length > 1 && (
          <span className="min-w-0 basis-[calc(50%-0.25rem)] md:basis-auto md:flex-none">
          <FilterPills
            label="Sort"
            value={sort}
            onChange={(v) => setSort(v as LessonSort)}
            dropdown
            phoneLabel={false}
            options={[
              { value: 'category', label: 'By Category' },
              { value: 'added', label: 'Recently Added' },
              { value: 'published', label: 'Newest Video' },
            ]}
          />
          </span>
        )}
        {!searching && (
          <TabReadCount ids={bySource.map((l) => l.id)} />
        )}
      </div>

      {courses.length > 0 && !searching && (
        <div className="-mt-2 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {[['videos', 'Video Lessons', bySource.filter((l) => !l.content.course).length] as const,
            ...courses.map((c) => [c, bySource.some((l) => l.content.course === c && l.content.order != null) ? `${c} Course` : c, bySource.filter((l) => l.content.course === c).length] as const),
          ].map(([key, label, n]) => (
            <button
              key={key}
              type="button"
              onClick={() => setShelf(key)}
              className={`shrink-0 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition ${
                activeShelf === key ? 'text-ink' : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
              }`}
              style={activeShelf === key ? { borderColor: `${ACCENT}aa`, backgroundColor: `${ACCENT}1a` } : undefined}
            >
              {label} <span className="tabular-nums text-ink-muted">{n}</span>
            </button>
          ))}
        </div>
      )}

      {searching && lessons.data !== null ? (
        <SearchResults hits={hits} query={query} scope={source === 'all' ? null : source} onClear={() => setQuery('')} />
      ) : lessons.data === null ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2].map((i) => (
            <SkeletonBar key={i} className="h-44 w-full" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-hairline bg-surface/40 px-5 py-10 text-center text-sm text-ink-muted">
          No lessons yet. Ask the assistant to summarize an educational video (e.g. an Course Author
          upload) and it'll appear here.
        </p>
      ) : sort !== 'category' ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {flat.map((l) => (
            <LessonCard key={l.id} lesson={l} account={account} added={sort === 'added'} />
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          {featured.length > 0 && (
            <section className="space-y-3">
              <SectionHeading label="Start Here" accent />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {featured.map((l) => (
                  <LessonCard key={l.id} lesson={l} account={account} featured />
                ))}
              </div>
            </section>
          )}
          {groups.map(([cat, rows]) => {
            // One row per shelf (2 / 3 / 4 cards as the width allows); See All
            // opens the rest. Remembered per shelf on this device.
            const open = openShelves.includes(cat)
            const more = rows.length > 2
            return (
              <section key={cat} className="space-y-3">
                <div className="flex items-center gap-3">
                  <SectionHeading label={cat} count={rows.length} />
                  {more && (
                    <button
                      type="button"
                      onClick={() => setOpenShelves((xs) => (open ? xs.filter((x) => x !== cat) : [...xs, cat]))}
                      aria-expanded={open}
                      className={`${TOGGLE_PILL} ml-auto ${
                        open ? 'flex' : rows.length > 4 ? 'flex' : rows.length > 3 ? 'flex 2xl:hidden' : 'flex xl:hidden'
                      }`}
                    >
                      {open ? 'Show Less' : `See All ${rows.length}`}
                      <ExpandIcon open={open} size="sm" />
                    </button>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {rows.map((l, i) => (
                    <div key={l.id} className={open ? '' : SHELF_ROW[Math.min(i, 4)]}>
                      <LessonCard lesson={l} account={account} />
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}


// ---- search ------------------------------------------------------------------

function SearchResults({ hits, query, scope, onClear }: { hits: LessonHit[]; query: string; scope: string | null; onClear: () => void }) {
  if (!hits.length)
    return (
      <p className="rounded-xl border border-dashed border-hairline bg-surface/40 px-5 py-8 text-center text-sm text-ink-muted">
        No lesson mentions “{query.trim()}”{scope ? ` in ${scope}` : ''}.{' '}
        <button type="button" onClick={onClear} className="font-semibold text-brand hover:underline">
          Clear search
        </button>
      </p>
    )
  return (
    <ul className="grid gap-2.5 lg:grid-cols-2">
      {hits.map((h) => (
        <li key={h.lesson.id}>
          <a
            href={`#/learn/${h.lesson.id}`}
            onClick={() => {
              try {
                sessionStorage.setItem('learn.hl', query)
              } catch {
                /* private mode: open without the highlight */
              }
            }}
            className="ui-lift block h-full rounded-xl border border-hairline bg-surface p-3.5 hover:border-edge"
          >
            <p className="line-clamp-2 text-[14px] font-semibold leading-snug text-ink">{h.lesson.title}</p>
            <p className="mt-1 text-[11px] text-ink-muted">
              {h.lesson.source}
              {h.lesson.content.category ? ` · ${h.lesson.content.category}` : ''} ·{' '}
              <span style={{ color: ACCENT }}>{h.where}</span>
            </p>
            <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-ink-2">
              {h.before}
              <mark className="rounded-sm px-0.5 font-semibold text-ink" style={{ backgroundColor: `${ACCENT}40` }}>
                {h.match}
              </mark>
              {h.after}
            </p>
          </a>
        </li>
      ))}
    </ul>
  )
}

/** Opened from a search: paint every match in the lesson (CSS Custom Highlight
 *  API, so nothing under React is changed) and scroll to the first one. */
function useSearchHighlight(ref: RefObject<HTMLElement | null>, ready: boolean, id: number) {
  useEffect(() => {
    if (!ready || !ref.current) return
    let q: string | null = null
    try {
      q = sessionStorage.getItem('learn.hl')
      sessionStorage.removeItem('learn.hl')
    } catch {
      return
    }
    const base = q ? highlightRegex(q) : null
    if (!base) return
    const re = new RegExp(base.source, 'gi')
    const ranges: Range[] = []
    const walker = document.createTreeWalker(ref.current, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.nodeValue ?? ''
      re.lastIndex = 0
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const term = m.slice(1).find((g) => g != null) ?? m[0]
        const at = m.index + m[0].indexOf(term)
        const r = document.createRange()
        r.setStart(n, at)
        r.setEnd(n, at + term.length)
        ranges.push(r)
        if (m[0].length === 0) re.lastIndex++
      }
    }
    if (!ranges.length) return
    const g = globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (...r: Range[]) => unknown }
    const hl = g.CSS?.highlights
    if (hl && g.Highlight) hl.set('learn-hit', new g.Highlight(...ranges))
    const top = ranges[0].getBoundingClientRect().top + window.scrollY - window.innerHeight / 3
    const t = window.setTimeout(() => window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' }), 120)
    return () => {
      window.clearTimeout(t)
      hl?.delete('learn-hit')
    }
  }, [ready, id, ref])
}

/** A folded shelf shows one row: 2 cards, 3 at xl, 4 at 2xl. */
const SHELF_ROW = ['', '', 'hidden xl:block', 'hidden 2xl:block', 'hidden']

function SectionHeading({ label, count, accent }: { label: string; count?: number; accent?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`h-4 w-1 rounded-full ${accent ? '' : 'bg-edge'}`}
        style={accent ? { backgroundColor: ACCENT } : undefined}
      />
      <h3 className="text-sm font-semibold uppercase tracking-wide text-ink-2">{label}</h3>
      {count != null && <span className="text-xs tabular-nums text-ink-muted">{count}</span>}
    </div>
  )
}

function LessonCard({
  lesson,
  account: _account,
  featured,
  added,
}: {
  lesson: Lesson
  account: Account
  featured?: boolean
  added?: boolean // sorted by Recently Added: show when it landed here
}) {
  const c = lesson.content
  const addedOn = added && lesson.created_at ? new Date(lesson.created_at).toLocaleDateString('en-CA') : null
  const art = artForLesson(lesson)
  const prog = useLessonProgressMap()[lesson.id]
  const stats = [
    [c.key_points.length, 'key points'],
    [c.frameworks.length, 'frameworks'],
    [c.charts.length + c.diagrams.length, 'visuals'],
    [c.stock_ideas.length, 'stock ideas'],
    [c.formulas?.length ?? 0, 'formulas'],
    [c.quiz?.length ?? 0, 'quiz questions'],
  ].filter(([n]) => (n as number) > 0) as [number, string][]

  return (
    <a
      href={`#/learn/${lesson.id}`}
      className={`ui-lift group relative flex flex-col overflow-hidden rounded-xl border bg-surface hover:border-edge ${
        featured ? 'border-transparent' : 'border-hairline'
      }`}
      style={featured ? { boxShadow: `inset 0 0 0 1.5px ${ACCENT}88` } : undefined}
    >
      {featured && (
        <span
          className="absolute right-2.5 top-2.5 z-10 rounded-full px-2 py-0.5 text-[10px] font-bold text-[#04211d]"
          style={{ backgroundColor: ACCENT }}
        >
          ★ Deep Dive
        </span>
      )}
      {/* themed scene banner — the topic art + a topic label so it reads at a glance */}
      <div className="relative h-24 w-full">
        <LessonArtwork kind={art.kind} className="absolute inset-0 h-full w-full" />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-semibold text-ink backdrop-blur-sm">
          {lesson.source}
        </span>
        <span className="absolute bottom-2 left-2.5 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-semibold text-ink backdrop-blur-sm">
          {c.course && c.order != null ? `Lesson ${c.order}` : art.label}
        </span>
        {prog && (prog.pct > 0 || prog.done) && (
          <span
            className="absolute bottom-2 right-2.5 rounded-full px-2 py-0.5 text-[10px] font-bold text-[#04211d] shadow"
            style={{ backgroundColor: prog.done ? '#3fbf6f' : ACCENT }}
          >
            {prog.done ? '✓ Read' : `${prog.pct}% read`}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        {(lesson.published || lesson.duration || addedOn) && (
          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
            {addedOn && <span className="font-semibold text-ink-2">Added {addedOn}</span>}
            {lesson.published && <span>{addedOn ? '· Video ' : ''}{lesson.published}</span>}
            {lesson.duration && <span>· {lesson.duration}</span>}
          </div>
        )}
        <h3 className="text-[15px] font-semibold leading-snug text-ink group-hover:text-ink">
          {lesson.title}
        </h3>
        {c.tldr && <p className="line-clamp-3 text-[13px] read-body">{c.tldr}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-ink-muted">
          {stats.map(([n, label]) => (
            <span key={label} className="tabular-nums">
              <b className="text-ink-2">{n}</b> {label}
            </span>
          ))}
        </div>
        {c.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {c.tags.slice(0, 4).map((t) => (
              <span key={t} className="rounded border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted">
                {t}
              </span>
            ))}
          </div>
        )}
        {/* reading-progress bar with a visible track + label */}
        {prog && (prog.pct > 0 || prog.done) && (
          <div className="flex items-center gap-2 pt-0.5">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-edge">
              <div
                className="h-full rounded-full transition-[width] duration-500"
                style={{
                  width: `${Math.max(5, prog.pct)}%`,
                  backgroundColor: prog.done ? '#3fbf6f' : ACCENT,
                }}
              />
            </div>
            <span
              className="shrink-0 text-[10px] font-bold tabular-nums"
              style={{ color: prog.done ? '#3fbf6f' : ACCENT }}
            >
              {prog.done ? '✓ 100%' : `${prog.pct}%`}
            </span>
          </div>
        )}
      </div>
    </a>
  )
}

// ---- detail ------------------------------------------------------------------

function LessonDetail({ id, account }: { id: number; account: Account }) {
  const lesson = usePolling(() => getLesson(id), 300_000, [id])
  const library = usePolling(getLessons, 300_000)
  const confirm = useConfirm()
  const back = previousPage()
  const printRef = useRef<HTMLDivElement | null>(null)
  // A lesson always opens at its top (also on Prev / Next): the browser treats a
  // hash link like history traversal and would keep the list's scroll position.
  // (a block body: an effect must return nothing or a cleanup function)
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [id])
  // Reading-progress tracking (anti-cheat: real time on page × scroll depth).
  const est = useMemo(
    () => (lesson.data ? estimateReadSeconds(lesson.data.content) : 300),
    [lesson.data],
  )
  const progress = useReadingTracker(id, printRef, est)
  useSearchHighlight(printRef, lesson.data != null, id)

  const remove = async () => {
    const ok = await confirm({
      title: 'Delete this lesson?',
      message: 'It will be removed from your Learn library. This cannot be undone.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      tone: 'danger',
    })
    if (!ok) return
    await deleteLesson(id).catch(() => {})
    window.location.hash = '#/learn'
  }

  if (lesson.error)
    return (
      <div className="space-y-4">
        <BackLink onClick={back.go} label={back.label} />
        <ErrorNote>{lesson.error}</ErrorNote>
      </div>
    )
  if (lesson.data == null) return <SkeletonBar className="h-96 w-full" />

  const l = lesson.data
  const c = l.content
  // the other lessons of its course, in order (for "Lesson N of M" + prev / next)
  const course = c.course
    ? (library.data ?? [])
        .filter((x) => x.content.course === c.course)
        .sort((a, b) => (a.content.order ?? 999) - (b.content.order ?? 999))
    : []
  const at = c.order != null ? course.findIndex((x) => x.id === l.id) : -1
  const prev = at > 0 ? course[at - 1] : null
  const next = at >= 0 && at < course.length - 1 ? course[at + 1] : null

  // Build the "on this page" jump list from whatever sections actually exist.
  const nav: { id: string; label: string }[] = []
  if (c.journey?.length) nav.push({ id: 'journey', label: c.journey_title || 'The journey' })
  if (c.key_points.length) nav.push({ id: 'key-points', label: 'Key points' })
  c.frameworks.forEach((f, i) => nav.push({ id: `framework-${i}`, label: f.title }))
  if (c.formulas?.length) nav.push({ id: 'formulas', label: 'Formulas & rules' })
  c.tables?.forEach((t, i) => nav.push({ id: `table-${i}`, label: t.title }))
  c.charts.forEach((ch, i) => nav.push({ id: `chart-${i}`, label: ch.title }))
  c.diagrams.forEach((d, i) => nav.push({ id: `diagram-${i}`, label: d.title || 'Diagram' }))
  if (c.principles.length) nav.push({ id: 'principles', label: 'Rules & principles' })
  if (c.stock_ideas.length) nav.push({ id: 'stocks', label: 'Stocks mentioned' })
  if (c.quotes.length) nav.push({ id: 'quotes', label: 'Worth remembering' })
  if (c.quiz?.length) nav.push({ id: 'quiz', label: 'Quiz' })
  if (c.takeaways.length) nav.push({ id: 'takeaways', label: 'Do this next' })
  if (c.glossary.length) nav.push({ id: 'glossary', label: 'Glossary' })
  if (c.related?.length) nav.push({ id: 'related', label: 'Related in app' })

  return (
    <div className="mx-auto max-w-7xl pb-12">
      <div className="mb-6">
        <BackLink onClick={back.go} label={back.label} title={l.title} />
      </div>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-12">
        {/* ---- main article (this element is what gets captured to PDF) ---- */}
        <article ref={printRef} className="min-w-0 space-y-8">
          <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
              <span
                className="rounded-full px-2 py-0.5 font-semibold"
                style={{ backgroundColor: `${ACCENT}22`, color: ACCENT }}
              >
                {l.source}
              </span>
              {c.course && (
                <span className="font-semibold text-ink-2">
                  {c.course}
                  {c.order != null && ` · Lesson ${c.order}${course.length ? ` of ${course.length}` : ''}`}
                </span>
              )}
              {l.published && <span>{l.published}</span>}
              {l.duration && <span>· {l.duration}</span>}
            </div>
            <h1 className="text-3xl font-bold leading-tight text-ink text-balance">{l.title}</h1>
            {c.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {c.tags.map((t) => (
                  <span key={t} className="rounded-full border border-hairline px-2 py-0.5 text-[11px] text-ink-2">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </header>

          {/* TL;DR hero */}
          {c.tldr && (
            <div
              className="rounded-xl border p-5 text-[15px] read-body"
              style={{ borderColor: `${ACCENT}55`, backgroundColor: `${ACCENT}12` }}
            >
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-widest" style={{ color: ACCENT }}>
                In one breath
              </p>
              {c.tldr}
            </div>
          )}

          {/* Headline numbers */}
          {!!c.stats?.length && <StatTiles stats={c.stats} />}

          {/* The journey (case studies, year reviews) */}
          {!!c.journey?.length && (
            <Section id="journey" title={c.journey_title || 'The journey'} kicker="Story">
              <JourneyTimeline steps={c.journey} />
            </Section>
          )}

          {/* Key points */}
          {c.key_points.length > 0 && (
            <Section id="key-points" title="Key points">
              <div className="grid gap-3 sm:grid-cols-2">
                {c.key_points.map((k, i) => (
                  <div key={i} className="rounded-xl border border-hairline bg-surface p-4">
                    <div className="mb-1 flex items-baseline gap-2">
                      <span className="text-lg leading-none">{k.icon || '•'}</span>
                      <h4 className="font-semibold text-ink">{k.title}</h4>
                    </div>
                    <p className="text-[13px] read-body">{k.detail}</p>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Frameworks */}
          {c.frameworks.map((f, i) => (
            <Section key={i} id={`framework-${i}`} title={f.title} kicker="Framework">
              <FrameworkFlow framework={f} />
            </Section>
          ))}

          {/* Formulas (course decks) */}
          {!!c.formulas?.length && (
            <Section id="formulas" title="Formulas &amp; rules" kicker="Calculate it">
              <FormulaCards formulas={c.formulas} />
            </Section>
          )}

          {/* Tables (course decks) */}
          {c.tables?.map((t, i) => (
            <Section key={i} id={`table-${i}`} title={t.title} kicker="Compare">
              <LessonTableView table={t} />
            </Section>
          ))}

          {/* Charts */}
          {c.charts.map((chart, i) => (
            <Section key={i} id={`chart-${i}`} title={chart.title} kicker="Chart" hideTitle>
              <div className="rounded-xl border border-hairline bg-surface p-4">
                <LessonChartView chart={chart} />
              </div>
            </Section>
          ))}

          {/* Diagrams */}
          {c.diagrams.map((d, i) => (
            <Section key={i} id={`diagram-${i}`} title={d.title || 'How it connects'} kicker="Diagram">
              <div className="rounded-xl border border-hairline bg-surface p-4">
                <MermaidDiagram chart={d.mermaid} />
              </div>
            </Section>
          ))}

          {/* Principles */}
          {c.principles.length > 0 && (
            <Section id="principles" title="Rules &amp; principles">
              <div className="grid gap-2.5 lg:grid-cols-2">
                {c.principles.map((p, i) => (
                  <PrincipleCard key={i} principle={p} />
                ))}
              </div>
            </Section>
          )}

          {/* Stock ideas */}
          {c.stock_ideas.length > 0 && (
            <Section id="stocks" title="Stocks mentioned">
              <div className="grid gap-3 sm:grid-cols-2">
                {c.stock_ideas.map((s, i) => (
                  <StockIdeaCard key={i} idea={s} account={account} />
                ))}
              </div>
            </Section>
          )}

          {/* Quotes */}
          {c.quotes.length > 0 && (
            <Section id="quotes" title="Worth remembering">
              <div className="grid gap-3 lg:grid-cols-2">
                {c.quotes.map((q, i) => (
                  <blockquote
                    key={i}
                    className="border-l-2 pl-4 text-[15px] italic read-body"
                    style={{ borderColor: ACCENT }}
                  >
                    “{q}”
                  </blockquote>
                ))}
              </div>
            </Section>
          )}

          {/* Quiz (course decks) */}
          {!!c.quiz?.length && (
            <Section id="quiz" title="Check yourself" kicker="Quiz">
              <LessonQuiz items={c.quiz} />
            </Section>
          )}

          {/* Takeaways */}
          {c.takeaways.length > 0 && (
            <Section id="takeaways" title="Do this next">
              <ul className="grid gap-2 lg:grid-cols-2">
                {c.takeaways.map((t, i) => (
                  <li key={i} className="flex items-start gap-2 text-[14px] text-ink-2">
                    <span className="mt-0.5" style={{ color: ACCENT }}>
                      ✓
                    </span>
                    {t}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Glossary */}
          {c.glossary.length > 0 && (
            <Section id="glossary" title="Glossary">
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                {c.glossary.map((g, i) => (
                  <div key={i} className="rounded-lg border border-hairline bg-surface/50 p-3">
                    <dt className="text-[13px] font-semibold text-ink">{g.term}</dt>
                    <dd className="text-[12.5px] read-body">{g.definition}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {/* Related — cross-links to the app features that apply this concept */}
          {c.related && c.related.length > 0 && (
            <Section id="related" title="Related in app" kicker="Put it to work">
              <div className="grid gap-3 sm:grid-cols-2">
                {c.related.map((r, i) => {
                  const external = /^https?:/i.test(r.href)
                  return (
                    <a
                      key={i}
                      href={r.href}
                      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
                      className="ui-lift group flex items-start gap-3 rounded-xl border border-hairline bg-surface p-4 hover:border-edge"
                    >
                      <span className="text-lg leading-none" style={{ color: ACCENT }}>
                        {external ? '↗' : '→'}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink group-hover:text-ink">{r.label}</span>
                        {r.note && <span className="block text-[12.5px] read-body">{r.note}</span>}
                      </span>
                    </a>
                  )
                })}
              </div>
            </Section>
          )}
          {/* Course navigation */}
          {(prev || next) && (
            <nav className="grid gap-3 border-t border-hairline pt-6 sm:grid-cols-2">
              {prev ? (
                <a href={`#/learn/${prev.id}`} className="ui-lift rounded-xl border border-hairline bg-surface p-4 hover:border-edge">
                  <span className="block text-[11px] text-ink-muted">← Lesson {prev.content.order}</span>
                  <span className="block font-semibold text-ink">{prev.title}</span>
                </a>
              ) : (
                <span />
              )}
              {next && (
                <a
                  href={`#/learn/${next.id}`}
                  className="ui-lift rounded-xl border bg-surface p-4 text-right hover:border-edge"
                  style={{ borderColor: `${ACCENT}66` }}
                >
                  <span className="block text-[11px]" style={{ color: ACCENT }}>
                    Next · Lesson {next.content.order} →
                  </span>
                  <span className="block font-semibold text-ink">{next.title}</span>
                </a>
              )}
            </nav>
          )}
        </article>

        {/* ---- sticky utility rail — uses the horizontal space for nav + actions ---- */}
        <LessonRail lesson={l} nav={nav} printRef={printRef} onDelete={remove} progress={progress} />
      </div>
    </div>
  )
}

// ---- detail sidebar ----------------------------------------------------------

function LessonRail({
  lesson,
  nav,
  printRef,
  onDelete,
  progress,
}: {
  lesson: Lesson
  nav: { id: string; label: string }[]
  printRef: RefObject<HTMLDivElement | null>
  onDelete: () => void
  progress: LessonProgress
}) {
  const c = lesson.content
  const stats = (
    [
      [c.key_points.length, 'key points'],
      [c.frameworks.length, 'frameworks'],
      [c.charts.length + c.diagrams.length, 'visuals'],
      [c.stock_ideas.length, 'stock ideas'],
      [c.principles.length, 'rules'],
      [c.glossary.length, 'terms'],
      [c.formulas?.length ?? 0, 'formulas'],
      [c.quiz?.length ?? 0, 'quiz questions'],
    ] as [number, string][]
  ).filter(([n]) => n > 0)

  return (
    <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
      <ReadingProgressCard p={progress} />
      <ExportCard lesson={lesson} printRef={printRef} onDelete={onDelete} />

      {stats.length > 0 && (
        <div className="rounded-xl border border-hairline bg-surface p-4">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-ink-muted">At a glance</p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {stats.map(([n, label]) => (
              <div key={label} className="tabular-nums">
                <div className="text-lg font-semibold leading-none" style={{ color: ACCENT }}>
                  {n}
                </div>
                <div className="text-[11px] text-ink-muted">{label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {nav.length > 1 && (
        <nav className="rounded-xl border border-hairline bg-surface p-4">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-ink-muted">On this page</p>
          <ul className="space-y-1">
            {nav.map((n) => (
              <li key={n.id}>
                <a
                  href={`#${n.id}`}
                  onClick={(e) => {
                    e.preventDefault()
                    document.getElementById(n.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }}
                  className="block truncate text-[12.5px] text-ink-2 hover:text-ink"
                >
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </aside>
  )
}

function ExportCard({
  lesson,
  printRef,
  onDelete,
}: {
  lesson: Lesson
  printRef: RefObject<HTMLDivElement | null>
  onDelete: () => void
}) {
  const canWrite = useCanWrite()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  const save = async () => {
    if (!printRef.current || busy) return
    setBusy(true)
    setMsg(null)
    try {
      await printLesson(printRef.current, lesson.title)
    } catch (e) {
      setMsg({ tone: 'err', text: `PDF failed: ${(e as Error).message}` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-hairline bg-surface p-4">
      {/^https?:/i.test(lesson.url) && (
        <GoLink href={lesson.url} external size="lg" className="w-full justify-center">
          ▶ Watch on YouTube
        </GoLink>
      )}
      <button
        type="button"
        onClick={save}
        disabled={busy}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
        style={{ backgroundColor: ACCENT }}
        title="Opens the print dialog — choose “Save as PDF” for a crisp, vector copy"
      >
        {busy ? 'Preparing…' : '⬇ Save as PDF'}
      </button>
      <p className="text-center text-[10.5px] leading-snug text-ink-muted">
        Opens your print dialog — pick <span className="text-ink-2">Save as PDF</span> for a crisp,
        selectable-text copy.
      </p>
      {msg && (
        <p className={`text-[11.5px] leading-snug ${msg.tone === 'ok' ? 'text-up' : 'text-down'}`}>{msg.text}</p>
      )}
      <button
        type="button"
        onClick={onDelete}
        disabled={!canWrite}
        title={canWrite ? undefined : CANNOT_WRITE_HINT}
        className="w-full pt-1 text-center text-[11px] text-ink-muted hover:text-down disabled:cursor-not-allowed disabled:opacity-40"
      >
        Delete lesson
      </button>
    </div>
  )
}

// ---- shared bits -------------------------------------------------------------


function Section({
  title,
  kicker,
  hideTitle,
  id,
  children,
}: {
  title: string
  kicker?: string
  hideTitle?: boolean
  id?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-4 space-y-3">
      {!hideTitle && (
        <div className="flex items-baseline gap-2">
          {kicker && (
            <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: ACCENT }}>
              {kicker}
            </span>
          )}
          <h3
            className="text-[13px] font-semibold uppercase tracking-wider text-ink-muted"
            dangerouslySetInnerHTML={{ __html: title }}
          />
        </div>
      )}
      {children}
    </section>
  )
}

function FrameworkFlow({ framework }: { framework: LessonFramework }) {
  return (
    <ol className="relative space-y-3 border-l border-hairline pl-6">
      {framework.steps.map((s, i) => (
        <li key={i} className="relative">
          <span
            className="absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-black"
            style={{ backgroundColor: ACCENT }}
          >
            {i + 1}
          </span>
          <p className="font-semibold text-ink">{s.label}</p>
          {s.detail && <p className="text-[13px] read-body">{s.detail}</p>}
        </li>
      ))}
    </ol>
  )
}

function PrincipleCard({ principle }: { principle: LessonPrinciple }) {
  return (
    <div className="rounded-lg border border-hairline bg-surface p-3.5">
      <p className="font-medium text-ink">{principle.rule}</p>
      {principle.why && <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-muted">{principle.why}</p>}
    </div>
  )
}

const BIAS: Record<string, { label: string; cls: string }> = {
  bullish: { label: '▲ Bullish', cls: 'border-up/50 text-up' },
  bearish: { label: '▼ Bearish', cls: 'border-down/50 text-down' },
  neutral: { label: '● Neutral', cls: 'border-hairline text-ink-muted' },
}

function StockIdeaCard({ idea, account }: { idea: LessonStockIdea; account: Account }) {
  const bias = idea.bias ? BIAS[idea.bias] : null
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="mb-1.5 flex items-center gap-2">
        <TickerLink code={idea.code} account={account} className="text-[15px] font-bold text-ink">
          {displayCode(idea.code)}
        </TickerLink>
        {idea.name && <span className="truncate text-[12px] text-ink-muted">{idea.name}</span>}
        {bias && (
          <span className={`ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${bias.cls}`}>
            {bias.label}
          </span>
        )}
      </div>
      <p className="text-[13px] read-body">{idea.thesis}</p>
      {idea.levels.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] tabular-nums text-ink-muted">
          {idea.levels.map((lv, i) => (
            <span key={i}>
              {lv.label} <b className="text-ink-2">{lv.price}</b>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

// ---- headline numbers + journey (Profit Academy case studies and reviews) ----

const TONE: Record<string, { fg: string; bg: string; ring: string }> = {
  up: { fg: 'text-up', bg: 'bg-up/10', ring: 'border-up/40' },
  down: { fg: 'text-down', bg: 'bg-down/10', ring: 'border-down/40' },
  neutral: { fg: 'text-ink', bg: 'bg-surface', ring: 'border-hairline' },
}

/** 2-4 big numbers right under the TL;DR: the story at a glance. */
function StatTiles({ stats }: { stats: LessonStat[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {stats.slice(0, 4).map((s, i) => {
        const t = TONE[s.tone ?? 'neutral'] ?? TONE.neutral
        return (
          <div key={i} className={`ui-rise rounded-xl border p-4 ${t.ring} ${t.bg}`} style={{ animationDelay: `${i * 70}ms` }}>
            <p className={`text-2xl font-black leading-tight tabular-nums ${t.fg}`}>{s.value}</p>
            <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{s.label}</p>
          </div>
        )
      })}
    </div>
  )
}

/** A story in steps down a line: a setback is red, a win green. */
function JourneyTimeline({ steps }: { steps: LessonJourneyStep[] }) {
  return (
    <ol className="relative space-y-4 pl-8">
      <span aria-hidden className="absolute bottom-2 left-[11px] top-2 w-0.5 rounded-full bg-gradient-to-b from-hairline via-edge to-hairline" />
      {steps.map((s, i) => {
        const tone = s.tone ?? 'neutral'
        const dot = tone === 'up' ? 'bg-up' : tone === 'down' ? 'bg-down' : 'bg-ink-muted'
        const t = TONE[tone] ?? TONE.neutral
        return (
          <li key={i} className="ui-rise relative" style={{ animationDelay: `${i * 60}ms` }}>
            <span aria-hidden className={`absolute -left-8 top-3 flex h-6 w-6 items-center justify-center rounded-full border-2 border-page ${dot} text-[10px] font-bold text-page`}>
              {i + 1}
            </span>
            <div className={`rounded-xl border p-3.5 ${t.ring} ${tone === 'neutral' ? 'bg-surface' : t.bg}`}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                {s.when && <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{s.when}</span>}
                <h4 className={`font-semibold ${tone === 'neutral' ? 'text-ink' : t.fg}`}>{s.title}</h4>
              </div>
              {s.detail && <p className="mt-1 text-[13px] read-body">{s.detail}</p>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
