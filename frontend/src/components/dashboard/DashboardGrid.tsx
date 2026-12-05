import { fillGaps, type Fill } from '../../lib/gridFill'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ICONS } from '../layout/Sidebar'
import { SECTIONS, WIDGETS, useDashboardLayout, type SectionId, type Size, type WidgetId } from '../../lib/dashboardLayout'
import { BADGE_TITLE, hasBadge, useNavBadges } from '../../lib/navBadges'
import { InWidget } from './widgetContext'
import { ExpandIcon } from '../ui/Disclosure'

/** Widgets showing the account's money: blurred while the Real account is
 *  locked (lib/privacy.tsx). */
const PRIVATE_WIDGETS = new Set(['portfolio', 'holdings', 'working'])

/* The customizable Dashboard: a welcome bar with the market clock, then the
 * widgets in category sections (Favorites first). Every widget can be starred
 * into Favorites, dragged to reorder (grip handle; touch-friendly), resized,
 * collapsed or hidden; Customize opens the full list. The layout persists
 * (lib/dashboardLayout.ts). */

// ---------------------------------------------------------------- icons

export function Glyph({ name, className = 'h-[18px] w-[18px]', stroke = 1.8 }: { name: string; className?: string; stroke?: number }) {
  const d = ICONS[name] ?? GLYPHS[name]
  if (!d) return null
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={d} />
    </svg>
  )
}
const GLYPHS: Record<string, string> = {
  grip: 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.9-5.3-2.8-5.3 2.8 1-5.9-4.2-4.1 5.9-.9z',
  chevron: 'M6 9l6 6 6-6',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  open: 'M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
  sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3 3.8M6.5 6.6C3.8 8.3 2 12 2 12s3.5 7 10 7a9.9 9.9 0 004.4-1M9.9 9.9a3 3 0 004.2 4.2',
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M19 12l-7 7-7-7',
  reset: 'M3 12a9 9 0 109-9M3 4v5h5',
  x: 'M6 6l12 12M18 6L6 18',
}

// ---------------------------------------------------------------- market clock

type Phase = 'pre' | 'open' | 'after' | 'closed'
function marketPhase(now: Date): { phase: Phase; label: string; next: string } {
  const ny = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const day = ny.getDay()
  const m = ny.getHours() * 60 + ny.getMinutes()
  const weekday = day >= 1 && day <= 5
  const fmt = (mins: number) => {
    const h = Math.floor(mins / 60)
    const mm = mins % 60
    return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${mm}m` : `${mm}m`
  }
  if (weekday && m >= 570 && m < 960) return { phase: 'open', label: 'US Market Open', next: `closes in ${fmt(960 - m)}` }
  if (weekday && m >= 240 && m < 570) return { phase: 'pre', label: 'Pre-Market', next: `opens in ${fmt(570 - m)}` }
  if (weekday && m >= 960 && m < 1200) return { phase: 'after', label: 'After-Hours', next: `ends in ${fmt(1200 - m)}` }
  // closed: minutes to the next 09:30 on a weekday
  let days = 0
  let d = day
  if (weekday && m < 240) days = 0
  else {
    days = 1
    d = (day + 1) % 7
  }
  while (d === 0 || d === 6) {
    days++
    d = (d + 1) % 7
  }
  const toOpen = days * 1440 + 570 - m
  return { phase: 'closed', label: 'US Market Closed', next: `opens in ${fmt(toOpen)}` }
}

const PHASE_STYLE: Record<Phase, string> = {
  open: 'border-up/40 bg-up/10 text-up',
  pre: 'border-[#3987e5]/40 bg-[#3987e5]/10 text-[#6aa8f0]',
  after: 'border-[#a78bfa]/40 bg-[#a78bfa]/10 text-[#b9a3fb]',
  closed: 'border-edge bg-page/60 text-ink-muted',
}

function MarketClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  const p = marketPhase(now)
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] font-semibold ${PHASE_STYLE[p.phase]}`}>
      <span className="relative flex h-2 w-2">
        {p.phase !== 'closed' && <span className="absolute inline-flex h-full w-full rounded-full bg-current opacity-60 motion-safe:animate-ping" />}
        <span className="relative inline-flex h-2 w-2 rounded-full bg-current" />
      </span>
      {p.label}
      <span className="font-normal opacity-80">· {p.next}</span>
    </span>
  )
}

function greeting(now = new Date()) {
  const h = now.getHours()
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

// ---------------------------------------------------------------- quick launch

const LAUNCH: { view: string; href: string; label: string; icon: string; accent: string; blurb: string }[] = [
  { view: 'signals', href: '#/signals', label: 'Signals', icon: 'signals', accent: '#0ca30c', blurb: 'Setups to act on' },
  { view: 'screener', href: '#/screener', label: 'Screener', icon: 'screener', accent: '#c98a2b', blurb: 'Find new names' },
  { view: 'backtest', href: '#/backtest', label: 'Backtest', icon: 'backtest', accent: '#3987e5', blurb: 'Test a strategy' },
  { view: 'valuation', href: '#/valuation', label: 'Fair Value', icon: 'valuation', accent: '#0d9488', blurb: 'Cheap vs rich' },
  { view: 'qmi', href: '#/qmi', label: 'QMI Scanner', icon: 'qmi', accent: '#14b8a6', blurb: 'Buy Zone calls' },
  { view: 'earnings', href: '#/earnings', label: 'Earnings', icon: 'earnings', accent: '#a855f7', blurb: 'This week' },
  { view: 'insight', href: '#/insight', label: 'Insight', icon: 'insight', accent: '#a78bfa', blurb: 'Channel summaries' },
  { view: 'news', href: '#/news', label: 'News', icon: 'news', accent: '#3987e5', blurb: 'Market headlines' },
  { view: 'watchlist', href: '#/watchlist', label: 'Watchlist', icon: 'watchlist', accent: '#f59e0b', blurb: 'Your names' },
  { view: 'alerts', href: '#/alerts', label: 'Alerts', icon: 'alerts', accent: '#ef4444', blurb: 'Price levels' },
  { view: 'learn', href: '#/learn', label: 'Learn', icon: 'learn', accent: '#14b8a6', blurb: 'Lessons & courses' },
  { view: 'notes', href: '#/notes', label: 'Notes', icon: 'notes', accent: '#eab308', blurb: 'Your journal' },
]

export function QuickLaunch() {
  const badges = useNavBadges()
  return (
    <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1 sm:grid sm:grid-cols-4 sm:overflow-visible lg:grid-cols-6">
      {LAUNCH.map((t, i) => {
        const b = badges[t.view]
        const lit = hasBadge(b)
        const sub = lit && b ? (BADGE_TITLE[t.view]?.(b.count) ?? t.blurb) : t.blurb
        return (
          <a
            key={t.view}
            href={t.href}
            className="ui-rise group/t relative flex w-36 shrink-0 snap-start items-center gap-2.5 rounded-xl border border-hairline bg-page/40 px-3 py-2.5 transition hover:-translate-y-0.5 hover:border-[var(--acc)] hover:bg-page/70 sm:w-auto"
            style={{ ['--acc' as string]: `${t.accent}80`, animationDelay: `${i * 25}ms` }}
          >
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition group-hover/t:scale-105"
              style={{ backgroundColor: `${t.accent}1f`, color: t.accent, boxShadow: `0 0 0 1px ${t.accent}33 inset` }}
            >
              <Glyph name={t.icon} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-ink">{t.label}</span>
              <span className={`block truncate text-[11px] ${lit ? 'text-brand' : 'text-ink-muted'}`}>{sub}</span>
            </span>
            {lit && b && b.count > 0 && (
              <span className="shrink-0 self-start rounded-full bg-brand/15 px-1.5 text-center text-[10.5px] font-bold leading-5 text-brand ring-1 ring-inset ring-brand/40">
                {b.count > 99 ? '99+' : b.count}
              </span>
            )}
          </a>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------- widget frame

const SPAN: Record<Size, string> = {
  full: 'md:col-span-2 xl:col-span-6',
  half: 'md:col-span-1 xl:col-span-3',
  third: 'md:col-span-1 xl:col-span-2',
}
const SIZE_LABEL: Record<Size, string> = { third: 'Small', half: 'Medium', full: 'Wide' }
const COLS6: Record<Size, number> = { full: 6, half: 3, third: 2 }
/** widgets whose content runs edge to edge (tables carry their own gutters) */
const FLUSH = new Set<WidgetId>([])

type Ops = ReturnType<typeof useDashboardLayout>['ops']

function IconBtn({ title, onClick, active, children, className = '' }: { title: string; onClick: () => void; active?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition hover:bg-page hover:text-ink ${className}`}
    >
      {children}
    </button>
  )
}

function WidgetMenu({ id, size, ops, onClose }: { id: WidgetId; size: Size; ops: Ops; onClose: () => void }) {
  const w = WIDGETS[id]
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, onClose)
  return (
    <>
      <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={onClose} />
      <div ref={box} role="menu" className="ui-rise absolute right-2 top-11 z-40 w-48 rounded-xl border border-edge bg-surface p-1.5 shadow-2xl shadow-black/60">
        {w.sizes.length > 1 && (
          <>
            <p className="px-2 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Width</p>
            <div className="mb-1 flex gap-1 px-1">
              {w.sizes.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => ops.setSize(id, s)}
                  className={`flex-1 rounded-md px-1.5 py-1 text-[11.5px] font-semibold ${s === size ? 'bg-edge text-ink' : 'text-ink-muted hover:bg-page hover:text-ink-2'}`}
                >
                  {SIZE_LABEL[s]}
                </button>
              ))}
            </div>
          </>
        )}
        <button type="button" role="menuitem" onClick={() => { ops.toggleHidden(id); onClose() }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-ink-2 hover:bg-page hover:text-ink">
          <Glyph name="eyeOff" className="h-4 w-4" /> Hide Widget
        </button>
      </div>
    </>
  )
}

function WidgetFrame({
  id,
  size,
  favorite,
  collapsed,
  editing,
  ops,
  index,
  fill,
  children,
}: {
  id: WidgetId
  /** extra span to close a hole beside it (lib/gridFill) */
  fill?: Fill
  size: Size
  favorite: boolean
  collapsed: boolean
  editing: boolean
  ops: Ops
  index: number
  children: React.ReactNode
}) {
  const w = WIDGETS[id]
  const [menu, setMenu] = useState(false)
  const [pop, setPop] = useState(false)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    ['--acc' as string]: w.accent,
    animationDelay: `${Math.min(index, 8) * 40}ms`,
    ...(fill?.xl ? { ['--fill-xl' as string]: fill.xl } : {}),
    ...(fill?.xlRows ? { ['--fill-xl-rows' as string]: fill.xlRows } : {}),
  }
  const fillCls = `${fill?.xl ? 'fill-xl' : ''} ${fill?.xlRows ? 'fill-xl-rows' : ''} ${fill?.md ? 'fill-md' : ''}`
  const star = () => {
    setPop(true)
    window.setTimeout(() => setPop(false), 400)
    ops.toggleFavorite(id)
  }
  return (
    <article
      ref={setNodeRef}
      style={style}
      data-private={PRIVATE_WIDGETS.has(id) ? '' : undefined}
      className={`ui-rise group/w relative flex min-w-0 flex-col rounded-2xl border bg-surface transition-[border-color,box-shadow] ${SPAN[size]} ${w.tall && size === 'third' ? 'xl:row-span-2' : ''} ${fillCls} ${
        isDragging ? 'z-10 border-[var(--acc)] opacity-40' : 'border-hairline hover:border-edge hover:shadow-[0_10px_30px_-18px_rgba(0,0,0,0.8)]'
      } ${editing ? 'ring-1 ring-inset ring-[var(--acc)]/30' : ''}`}
    >
      {/* a hairline of the widget's accent along the top edge */}
      <span aria-hidden className="pointer-events-none absolute inset-x-6 top-0 h-px opacity-50" style={{ background: `linear-gradient(90deg, transparent, ${w.accent}, transparent)` }} />
      <header className="flex items-center gap-2 px-3 pb-2 pt-3 sm:px-4">
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          title="Drag to reorder"
          aria-label={`Drag ${w.title} to reorder`}
          // Collapsed to zero width (and its gap cancelled) until the widget is
          // hovered / focused or Arrange is on, so the title sits flush left.
          className={`inline-flex h-7 shrink-0 cursor-grab touch-none items-center justify-center overflow-hidden rounded text-ink-muted transition-all duration-200 hover:text-ink active:cursor-grabbing ${
            editing
              ? '-ml-1 w-5 opacity-100'
              : '-mr-2 w-0 opacity-0 focus-visible:-ml-1 focus-visible:mr-0 focus-visible:w-5 focus-visible:opacity-100 sm:group-hover/w:-ml-1 sm:group-hover/w:mr-0 sm:group-hover/w:w-5 sm:group-hover/w:opacity-100'
          }`}
        >
          <Glyph name="grip" className="h-4 w-4" stroke={2.6} />
        </button>
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: `${w.accent}1f`, color: w.accent, boxShadow: `0 0 0 1px ${w.accent}33 inset` }}
        >
          <Glyph name={w.icon} className="h-[17px] w-[17px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[14px] font-semibold text-ink">{w.title}</h3>
          <p className="hidden truncate text-[11px] text-ink-muted sm:block">{w.blurb}</p>
        </div>
        <div className="flex shrink-0 items-center">
          {w.href && (
            <a href={w.href} title={`Open ${w.title}`} className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-semibold text-ink-muted transition hover:bg-page hover:text-ink">
              <span className="hidden sm:inline">Open</span>
              <Glyph name="open" className="h-3.5 w-3.5" />
            </a>
          )}
          <IconBtn title={favorite ? 'Remove from Favorites' : 'Add to Favorites'} onClick={star} active={favorite}>
            <svg viewBox="0 0 24 24" className={`h-4 w-4 transition-transform ${pop ? 'scale-125' : ''}`} fill={favorite ? 'var(--color-brand)' : 'none'} stroke={favorite ? 'var(--color-brand)' : 'currentColor'} strokeWidth={1.8} strokeLinejoin="round">
              <path d={GLYPHS.star} />
            </svg>
          </IconBtn>
          <IconBtn title="Widget options" onClick={() => setMenu((v) => !v)} active={menu}>
            <Glyph name="dots" className="h-4 w-4" stroke={3} />
          </IconBtn>
          <button type="button" title={collapsed ? 'Show' : 'Fold'} aria-expanded={!collapsed} onClick={() => ops.toggleCollapsed(id)} className="group ml-0.5 cursor-pointer">
            <ExpandIcon open={!collapsed} />
          </button>
        </div>
      </header>
      {menu && <WidgetMenu id={id} size={size} ops={ops} onClose={() => setMenu(false)} />}
      {/* the body folds with a grid-rows transition (no height measuring) */}
      {/* flex-1 + h-full: the body fills the card's row height, so a widget can
          pin its footer to the bottom and paired cards line up */}
      <div className={`grid flex-1 transition-[grid-template-rows] duration-300 ease-out ${collapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}>
        <div className="min-h-0 overflow-hidden">
          <div className={`h-full ${FLUSH.has(id) ? 'pb-2' : 'px-3 pb-4 sm:px-4'}`}>
            <InWidget.Provider value={true}>{children}</InWidget.Provider>
          </div>
        </div>
      </div>
    </article>
  )
}

/** The floating copy that follows the pointer while dragging. */
function DragGhost({ id }: { id: WidgetId }) {
  const w = WIDGETS[id]
  return (
    <div className="flex items-center gap-2.5 rounded-2xl border bg-surface/95 px-4 py-3 shadow-2xl shadow-black/70 backdrop-blur" style={{ borderColor: w.accent }}>
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg" style={{ backgroundColor: `${w.accent}1f`, color: w.accent }}>
        <Glyph name={w.icon} className="h-[17px] w-[17px]" />
      </span>
      <span className="text-[14px] font-semibold text-ink">{w.title}</span>
    </div>
  )
}

// ---------------------------------------------------------------- customize drawer

function CustomizeDrawer({ dl, onClose }: { dl: ReturnType<typeof useDashboardLayout>; onClose: () => void }) {
  const { layout, ops, sizeOf } = dl
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-edge bg-surface shadow-2xl motion-safe:animate-[ui-slide-in_0.28s_cubic-bezier(0.2,0.7,0.2,1)]">
        <div className="flex items-center gap-3 border-b border-hairline px-5 py-4">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#7c6cf0]/15 text-[#a89cf5]">
            <Glyph name="sliders" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink">Customize Dashboard</h2>
            <p className="text-[12px] text-ink-muted">Show, star, resize and order your widgets. Drag on the Dashboard to reorder.</p>
          </div>
          <IconBtn title="Close" onClick={onClose}>
            <Glyph name="x" className="h-4 w-4" />
          </IconBtn>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {layout.sections.map((s, si) => (
            <section key={s} className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md" style={{ backgroundColor: `${SECTIONS[s].accent}1f`, color: SECTIONS[s].accent }}>
                  <Glyph name={SECTIONS[s].icon} className="h-3.5 w-3.5" />
                </span>
                <h3 className="flex-1 text-[12.5px] font-semibold uppercase tracking-wider text-ink-2">{SECTIONS[s].title}</h3>
                <IconBtn title="Move section up" onClick={() => ops.moveSection(s, -1)} className={si === 0 ? 'invisible' : ''}>
                  <Glyph name="up" className="h-3.5 w-3.5" />
                </IconBtn>
                <IconBtn title="Move section down" onClick={() => ops.moveSection(s, 1)} className={si === layout.sections.length - 1 ? 'invisible' : ''}>
                  <Glyph name="down" className="h-3.5 w-3.5" />
                </IconBtn>
              </div>
              <ul className="space-y-1.5">
                {layout.order[s].map((id) => {
                  const w = WIDGETS[id]
                  const hidden = layout.hidden.includes(id)
                  const fav = layout.favorites.includes(id)
                  return (
                    <li key={id} className={`flex items-center gap-2.5 rounded-xl border border-hairline px-2.5 py-2 transition ${hidden ? 'opacity-50' : 'bg-page/40'}`}>
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md" style={{ backgroundColor: `${w.accent}1f`, color: w.accent }}>
                        <Glyph name={w.icon} className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-ink">{w.title}</span>
                        <span className="block truncate text-[11px] text-ink-muted">{w.blurb}</span>
                      </span>
                      {w.sizes.length > 1 && !hidden && (
                        <select
                          aria-label={`${w.title} width`}
                          value={sizeOf(id)}
                          onChange={(e) => ops.setSize(id, e.target.value as Size)}
                          className="rounded-md border border-edge bg-page px-1 py-0.5 text-[11.5px] text-ink-2"
                        >
                          {w.sizes.map((sz) => (
                            <option key={sz} value={sz}>
                              {SIZE_LABEL[sz]}
                            </option>
                          ))}
                        </select>
                      )}
                      <IconBtn title={fav ? 'Remove from Favorites' : 'Add to Favorites'} onClick={() => ops.toggleFavorite(id)} active={fav}>
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill={fav ? 'var(--color-brand)' : 'none'} stroke={fav ? 'var(--color-brand)' : 'currentColor'} strokeWidth={1.8} strokeLinejoin="round">
                          <path d={GLYPHS.star} />
                        </svg>
                      </IconBtn>
                      <IconBtn title={hidden ? 'Show widget' : 'Hide widget'} onClick={() => ops.toggleHidden(id)} active={!hidden}>
                        <Glyph name={hidden ? 'eyeOff' : 'eye'} className="h-4 w-4" />
                      </IconBtn>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-hairline px-5 py-3">
          <button type="button" onClick={ops.reset} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-muted hover:text-ink">
            <Glyph name="reset" className="h-4 w-4" /> Reset to Default
          </button>
          <button type="button" onClick={onClose} className="rounded-lg bg-[#2a62b8] px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-[#3a74cc]">
            Done
          </button>
        </div>
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------- the grid

export function DashboardGrid({
  render,
  toolbar,
  glance,
}: {
  /** each widget's content */
  render: Record<WidgetId, () => React.ReactNode>
  /** extra controls for the welcome bar (the account toggle) */
  toolbar?: React.ReactNode
  /** the live highlights row under the greeting */
  glance?: React.ReactNode
}) {
  const dl = useDashboardLayout()
  const { layout, ops, sizeOf, widgetsIn } = dl
  const [editing, setEditing] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [dragging, setDragging] = useState<WidgetId | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const sections: SectionId[] = useMemo(() => (layout.favorites.length || editing ? ['favorites', ...layout.sections] : [...layout.sections]), [layout, editing])
  const sectionOf = (id: WidgetId): SectionId => (layout.favorites.includes(id) ? 'favorites' : WIDGETS[id].section)

  const onDragStart = (e: DragStartEvent) => setDragging(e.active.id as WidgetId)
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null)
    const a = e.active.id as WidgetId
    const o = e.over?.id as WidgetId | undefined
    if (!o || a === o) return
    const s = sectionOf(a)
    if (sectionOf(o) !== s) return // reorder within a section; star to move into Favorites
    const ids = layout.order[s]
    ops.reorder(s, arrayMove(ids, ids.indexOf(a), ids.indexOf(o)))
  }
  const hiddenCount = layout.hidden.length
  const [now] = useState(() => new Date())

  return (
    <div className="space-y-6">
      {/* welcome bar */}
      <div className="ui-rise relative overflow-hidden rounded-2xl border border-hairline bg-surface px-4 py-4 sm:px-5">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full opacity-[0.18] blur-3xl"
          style={{ background: 'radial-gradient(circle, #7c6cf0, transparent 70%)' }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-28 left-1/3 h-56 w-56 rounded-full opacity-[0.12] blur-3xl"
          style={{ background: 'radial-gradient(circle, #22b8cf, transparent 70%)' }}
        />
        <div className="relative flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium text-ink-muted">
              {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
            <h1 className="mt-0.5 text-[22px] font-semibold tracking-tight text-ink sm:text-[24px]">
              {greeting(now)}, <span className="bg-gradient-to-r from-brand to-brand-2 bg-clip-text text-transparent">Trader</span>
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MarketClock />
            {toolbar}
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              aria-pressed={editing}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-semibold transition ${
                editing ? 'border-[#7c6cf0] bg-[#7c6cf0]/15 text-[#b4a9f7]' : 'border-edge text-ink-2 hover:border-ink-muted hover:text-ink'
              }`}
            >
              <Glyph name="grip" className="h-3.5 w-3.5" stroke={2.6} />
              {editing ? 'Done Arranging' : 'Arrange'}
            </button>
            <button
              type="button"
              onClick={() => setDrawer(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-edge px-3 py-1 text-[12px] font-semibold text-ink-2 transition hover:border-ink-muted hover:text-ink"
            >
              <Glyph name="sliders" className="h-3.5 w-3.5" />
              Customize
              {hiddenCount > 0 && <span className="rounded-full bg-edge px-1.5 text-[10.5px] text-ink-muted">{hiddenCount} hidden</span>}
            </button>
          </div>
        </div>
        {glance}
        {editing && (
          <p className="relative mt-3 rounded-lg border border-[#7c6cf0]/30 bg-[#7c6cf0]/10 px-3 py-2 text-[12px] text-[#c4bbf8]">
            Drag a widget by its <Glyph name="grip" className="inline h-3.5 w-3.5 align-[-2px]" stroke={2.6} /> handle to reorder it within its section. Tap ★ to pin it to Favorites, ⋯ to resize or hide it.
          </p>
        )}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        {sections.map((s) => {
          const ids = widgetsIn(s)
          const meta = SECTIONS[s]
          const closed = layout.collapsedSections.includes(s)
          if (!ids.length && !(s === 'favorites' && editing)) return null
          return (
            <section key={s} className="space-y-3" aria-label={meta.title}>
              <button type="button" onClick={() => ops.toggleSection(s)} className="group group/s flex w-full cursor-pointer items-center gap-2.5 text-left" aria-expanded={!closed}>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg" style={{ backgroundColor: `${meta.accent}1a`, color: meta.accent }}>
                  {s === 'favorites' ? (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="var(--color-brand)" stroke="var(--color-brand)" strokeWidth={1.6} strokeLinejoin="round">
                      <path d={GLYPHS.star} />
                    </svg>
                  ) : (
                    <Glyph name={meta.icon} className="h-4 w-4" />
                  )}
                </span>
                <h2 className="text-[15px] font-semibold text-ink">{meta.title}</h2>
                <span className="hidden text-[12px] text-ink-muted sm:inline">{meta.blurb}</span>
                <span className="h-px flex-1 bg-gradient-to-r from-hairline to-transparent" />
                <span className="text-[11.5px] text-ink-muted">{ids.length}</span>
                <ExpandIcon open={!closed} />
              </button>
              {!closed &&
                (ids.length ? (
                  <SortableContext items={ids} strategy={rectSortingStrategy}>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-flow-dense xl:grid-cols-6">
                      {(() => {
                        // stretch the widget beside any hole the sizes leave (lib/gridFill)
                        const fills = fillGaps(
                          ids.map((x) => {
                            const sz = sizeOf(x)
                            return { w: COLS6[sz], h: WIDGETS[x].tall && sz === 'third' ? 2 : 1, md: sz === 'full' ? 2 : 1 }
                          }),
                        )
                        return ids.map((id, i) => (
                        <WidgetFrame
                          key={id}
                          id={id}
                          index={i}
                          fill={fills[i]}
                          size={sizeOf(id)}
                          favorite={layout.favorites.includes(id)}
                          collapsed={layout.collapsed.includes(id)}
                          editing={editing}
                          ops={ops}
                        >
                          {render[id]()}
                        </WidgetFrame>
                        ))
                      })()}
                    </div>
                  </SortableContext>
                ) : (
                  <p className="rounded-2xl border border-dashed border-edge px-4 py-6 text-center text-[12.5px] text-ink-muted">
                    Star ★ any widget to pin it here, at the top of your Dashboard.
                  </p>
                ))}
            </section>
          )
        })}
        <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2,0.7,0.2,1)' }}>{dragging ? <DragGhost id={dragging} /> : null}</DragOverlay>
      </DndContext>

      {drawer && <CustomizeDrawer dl={dl} onClose={() => setDrawer(false)} />}
    </div>
  )
}
