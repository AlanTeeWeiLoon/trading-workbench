import { usePageVisible } from '../../lib/pageVisible'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { SHELL } from '../../lib/layout'
import { previousPage, routeOf } from '../../hooks/useHashRoute'

/** True once `ref`'s element has scrolled up under the sticky app header —
 *  i.e. the user can no longer see it. */
export function useScrolledPast<T extends Element>() {
  const ref = useRef<T>(null)
  const [past, setPast] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const header = document.querySelector<HTMLElement>('[data-app-header]')
    let io: IntersectionObserver | null = null
    const watch = () => {
      io?.disconnect()
      // the header's own height is the top edge of what's visible
      const top = Math.round(header?.getBoundingClientRect().height ?? 0)
      io = new IntersectionObserver(
        ([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < top + 1),
        { rootMargin: `-${top}px 0px 0px 0px` },
      )
      io.observe(el)
    }
    watch()
    const ro = header ? new ResizeObserver(watch) : null
    if (header) ro!.observe(header)
    return () => {
      io?.disconnect()
      ro?.disconnect()
    }
  }, [])
  return [ref, past] as const
}

/** A compact strip hanging just under the sticky header, for a page's back
 *  affordance once its own copy has scrolled away. It floats (#app-header-overlay
 *  is absolutely placed) and fades / slides rather than mounting, so it never
 *  changes the header's height or jolts the page as you reach the top. */
export function HeaderStrip({ show, children, className = '' }: { show: boolean; children: React.ReactNode; className?: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setSlot(document.getElementById('app-header-overlay')), [])
  const visible = usePageVisible() // a kept-but-hidden page must not show its strip
  if (!slot || !visible) return null
  return createPortal(
    <div
      aria-hidden={!show}
      inert={!show}
      className={`border-y border-hairline bg-page/95 py-1.5 shadow-[0_8px_16px_-12px_rgba(0,0,0,0.8)] backdrop-blur transition duration-200 ease-out motion-reduce:transition-none ${
        show ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none -translate-y-1.5 opacity-0'
      } ${className}`}
    >
      <div className={`${SHELL} flex min-w-0 items-center gap-3`}>{children}</div>
    </div>,
    slot,
  )
}

/* A page that shows its own back button registers it here, so the app-level
 * one (PageBack) steps aside instead of doubling up. Only a VISIBLE page counts
 * (a kept-but-hidden stock page doesn't). */
// `own` = a page's own BackLink / BackPill; `chips` = the title-row chip that
// PageIcon draws. The chip steps aside for an own one; the fallback row
// (PageBack) steps aside for either.
let ownBacks = 0
let chipBacks = 0
const backSubs = new Set<() => void>()
export function useRegisterBack(on = true, chip = false) {
  const visible = usePageVisible()
  useLayoutEffect(() => {
    if (!visible || !on) return
    if (chip) chipBacks++
    else ownBacks++
    backSubs.forEach((f) => f())
    return () => {
      if (chip) chipBacks--
      else ownBacks--
      backSubs.forEach((f) => f())
    }
  }, [visible, on, chip])
}
const subscribeBacks = (f: () => void) => {
  backSubs.add(f)
  return () => backSubs.delete(f)
}
/** True while the current page shows a back button of its own (`includeChip`:
 *  counting the title-row chip too). */
export function usePageHasBack(includeChip = true) {
  return useSyncExternalStore(subscribeBacks, () => ownBacks > 0 || (includeChip && chipBacks > 0))
}

/** The back button: a rounded tile the size of the page-title icon with a
 *  chevron. The destination's name slides out on hover / focus (`showLabel`
 *  keeps it out — for detail pages with no title icon beside it). */
export function BackChip({
  onClick,
  label,
  size = 'sm',
  showLabel = false,
  btnRef,
}: {
  onClick: () => void
  label: string
  size?: 'sm' | 'md'
  showLabel?: boolean
  btnRef?: React.Ref<HTMLButtonElement>
}) {
  const h = size === 'md' ? 'h-10' : 'h-8'
  const w = size === 'md' ? 'w-10' : 'w-8'
  return (
    <button
      ref={btnRef}
      type="button"
      onClick={onClick}
      aria-label={`Back to ${label}`}
      className={`group inline-flex shrink-0 cursor-pointer items-center rounded-xl border border-edge bg-surface text-ink-2 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset] transition-all duration-300 ease-out hover:border-brand/45 hover:bg-brand/10 hover:text-ink focus-visible:border-brand/45 motion-reduce:transition-none ${h}`}
    >
      <span className={`flex shrink-0 items-center justify-center ${h} ${w}`}>
        <svg viewBox="0 0 16 16" fill="none" aria-hidden className="h-4 w-4 transition-transform duration-300 group-hover:-translate-x-0.5 motion-reduce:transition-none">
          <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span
        className={`overflow-hidden whitespace-nowrap text-[12.5px] font-semibold transition-all duration-300 ease-out motion-reduce:transition-none ${
          showLabel
            ? 'max-w-[14rem] -ml-1 pr-3 opacity-100'
            : 'max-w-0 opacity-0 group-hover:-ml-1 group-hover:max-w-[12rem] group-hover:pr-3 group-hover:opacity-100 group-focus-visible:-ml-1 group-focus-visible:max-w-[12rem] group-focus-visible:pr-3 group-focus-visible:opacity-100'
        }`}
      >
        {label}
      </span>
    </button>
  )
}

/** The chip PageIcon puts left of a page's title icon: back to the previous
 *  page in this tab (or the Dashboard). Hidden on the Dashboard with nowhere to
 *  go, and when the page already shows its own back link. */
export function TitleBackChip({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const own = usePageHasBack(false)
  const visible = usePageVisible()
  // the Dashboard is home: no back chip there, ever
  const home = routeOf(window.location.hash).view === 'home'
  const show = visible && !own && !home
  useRegisterBack(show, true)
  if (!show) return null
  const back = previousPage()
  return <BackChip onClick={back.go} label={back.label} size={size} />
}

/** The "← Back to Insight" link detail pages open with. Scroll past it and it
 *  stays reachable: a slim copy (with the page's `title`) rides in the sticky
 *  header, so going back never needs a scroll to the top. */
export function BackLink({ onClick, label, title, register = true }: { onClick: () => void; label: string; title?: string; register?: boolean }) {
  const [ref, past] = useScrolledPast<HTMLButtonElement>()
  useRegisterBack(register)
  return (
    <>
      <BackChip btnRef={ref} onClick={onClick} label={label} showLabel />
      <HeaderStrip show={past}>
        <BackPill onClick={onClick} label={label} register={false} />
        {title && <span className="min-w-0 truncate text-[13px] font-semibold text-ink">{title}</span>}
        <TopButton />
      </HeaderStrip>
    </>
  )
}

/** The compact back button used inside the header strip (and the stock page's
 *  section bar). */
export function BackPill({ onClick, label, register = true }: { onClick: () => void; label: string; register?: boolean }) {
  useRegisterBack(register) // not when it's BackLink's own strip copy
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Back to ${label}`}
      aria-label={`Back to ${label}`}
      className="group flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-edge bg-surface py-0.5 pl-0.5 pr-3 text-[12.5px] font-semibold text-ink-2 transition hover:border-brand/50 hover:text-ink"
    >
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand/15 text-brand transition group-hover:bg-brand group-hover:text-page">
        <Chevron className="h-3 w-3 transition-transform group-hover:-translate-x-px" />
      </span>
      <span className="max-w-[9rem] truncate">{label}</span>
    </button>
  )
}

function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`h-3.5 w-3.5 ${className}`}>
      <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Back to the top of the page. */
export function TopButton({ className = 'ml-auto' }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      title="Back to the top"
      aria-label="Back to the top"
      className={`shrink-0 cursor-pointer rounded-full border border-hairline px-2.5 py-1 text-[12px] font-semibold text-ink-muted transition hover:border-edge hover:text-ink ${className}`}
    >
      ↑ Top
    </button>
  )
}
