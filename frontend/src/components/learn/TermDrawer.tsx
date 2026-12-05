// A financial term, read without leaving the page: any link to
// '#/learn/terms/{key}' clicked outside Learn (the Profile's Key Metrics, a
// related-term chip in here…) opens this instead of navigating. A side panel
// on a wide screen — the page stays in view beside it — and a bottom sheet on
// a phone (drag it down, tap the backdrop, Back or Esc to close). Related terms
// open in place with a ← back step. Mounted once in App; the term content is
// lazy so the 60-term guide stays out of the entry bundle.
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useScrollLock } from '../../hooks/useScrollLock'
import { useIsCompact } from '../../lib/viewport'
import { SkeletonBar } from '../ui/Skeleton'
import { GoLink } from '../ui/GoLink'

const TermDrawerBody = lazy(() => import('./TermDrawerBody'))

const OPEN = 'open-term'
const HREF = /^#\/learn\/terms\/([\w-]+)$/

export function TermDrawer() {
  const [stack, setStack] = useState<string[]>([])
  const compact = useIsCompact()
  const open = stack.length > 0
  const key = stack[stack.length - 1]
  const close = () => setStack([])
  const scroller = useRef<HTMLDivElement>(null)

  // term links anywhere outside Learn open here instead of leaving the page
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as HTMLElement).closest?.('a[href^="#/learn/terms/"]')
      if (!a) return
      const inDrawer = !!a.closest('[data-term-drawer]')
      if (!inDrawer && window.location.hash.startsWith('#/learn')) return // on Learn: navigate as usual
      const m = (a.getAttribute('href') ?? '').match(HREF)
      if (!m) return
      e.preventDefault()
      setStack((s) => (inDrawer ? [...s, m[1]] : [m[1]]))
    }
    const onOpen = (e: Event) => setStack([(e as CustomEvent<string>).detail])
    document.addEventListener('click', onClick, true)
    window.addEventListener(OPEN, onOpen)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener(OPEN, onOpen)
    }
  }, [])

  // a new term starts at its top
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [key])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setStack([])
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  useScrollLock(open)

  // phone / browser Back closes the drawer instead of leaving the page
  useEffect(() => {
    if (!open) return
    history.pushState({ ...(history.state ?? {}), term: true }, '')
    let popped = false
    const onPop = () => {
      popped = true
      setStack([])
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (!popped && history.state?.term) history.back()
    }
  }, [open])

  // Bottom sheet: drag it down to close — from the header, the backdrop, or the
  // content once it's scrolled to the top. Native, non-passive listeners: React's
  // touch handlers are passive, so they couldn't stop iOS scrolling the page
  // behind (body overflow:hidden doesn't hold on iOS) — and the sheet's own
  // transform transition made it lag the finger and spring back up on release.
  const root = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const box = root.current
    if (!open || !compact || !box) return
    let y0 = 0
    let t0 = 0
    let dy = 0
    let canDrag = false
    let dragging = false
    const onStart = (e: TouchEvent) => {
      const t = e.target as Node
      y0 = e.touches[0].clientY
      t0 = performance.now()
      dy = 0
      dragging = false
      const sc = scroller.current
      // the header / backdrop always drag; the content only from its top
      canDrag = !!head.current?.contains(t) || !sheet.current?.contains(t) || (!!sc && sc.contains(t) && sc.scrollTop <= 0)
    }
    const onMove = (e: TouchEvent) => {
      const el = sheet.current
      if (!el) return
      dy = e.touches[0].clientY - y0
      const inContent = !!scroller.current?.contains(e.target as Node)
      if (!dragging && canDrag && dy > 4) {
        dragging = true
        el.style.transition = 'none'
      }
      if (dragging) {
        e.preventDefault()
        el.style.transform = `translateY(${Math.max(0, dy)}px)`
        return
      }
      // anywhere but the scrolling content: never let the page behind move
      if (!inContent) e.preventDefault()
    }
    const onEnd = () => {
      const el = sheet.current
      if (!el || !dragging) return
      dragging = false
      const fast = dy > 40 && dy / Math.max(1, performance.now() - t0) > 0.6
      el.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)'
      if (dy > 110 || fast) {
        el.style.transform = 'translateY(100%)'
        window.setTimeout(() => closeRef.current(), 200)
      } else {
        el.style.transform = 'translateY(0)'
        window.setTimeout(() => {
          el.style.transition = ''
          el.style.transform = ''
        }, 230)
      }
    }
    box.addEventListener('touchstart', onStart, { passive: true })
    box.addEventListener('touchmove', onMove, { passive: false })
    box.addEventListener('touchend', onEnd)
    box.addEventListener('touchcancel', onEnd)
    return () => {
      box.removeEventListener('touchstart', onStart)
      box.removeEventListener('touchmove', onMove)
      box.removeEventListener('touchend', onEnd)
      box.removeEventListener('touchcancel', onEnd)
    }
  }, [open, compact])

  if (!open) return null
  return createPortal(
    <div ref={root} className="fixed inset-0 z-[70] overscroll-none" data-term-drawer>
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[1px] motion-safe:animate-[term-fade_0.2s_ease-out]" onClick={close} aria-hidden />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Financial term"
        className={
          compact
            ? 'absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-2xl border-t border-hairline bg-page shadow-2xl will-change-transform motion-safe:animate-[term-up_0.28s_cubic-bezier(0.2,0.8,0.2,1)]'
            : 'absolute bottom-0 right-0 top-0 flex w-[min(40rem,94vw)] flex-col border-l border-hairline bg-page shadow-2xl motion-safe:animate-[term-in_0.28s_cubic-bezier(0.2,0.8,0.2,1)]'
        }
        style={compact ? { paddingBottom: 'env(safe-area-inset-bottom, 0px)' } : { paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div ref={head} className="shrink-0 touch-none border-b border-hairline px-4 pb-2.5 pt-2">
          {compact && <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-edge" aria-hidden />}
          <div className="flex items-center gap-2">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={() => setStack((s) => s.slice(0, -1))}
                className="cursor-pointer rounded-md px-1.5 py-1 text-[13px] font-semibold text-ink-2 hover:bg-edge/60 hover:text-ink"
                title="Back to the previous term"
              >
                ←
              </button>
            )}
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">📖 Financial Term</span>
            <GoLink
              href={`#/learn/terms/${key}`}
              onClick={(e) => {
                e.preventDefault()
                setStack([])
                window.location.hash = `#/learn/terms/${key}`
              }}
              className="ml-auto"
              title="Open this term on the Learn page"
            >
              Open in Learn
            </GoLink>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="cursor-pointer rounded-md px-2 py-1 text-[15px] leading-none text-ink-muted hover:bg-edge/60 hover:text-ink"
            >
              ✕
            </button>
          </div>
        </div>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
          <Suspense fallback={<div className="space-y-3"><SkeletonBar className="h-8 w-2/3" /><SkeletonBar className="h-40 w-full" /></div>}>
            <TermDrawerBody termKey={key} />
          </Suspense>
        </div>
      </div>
    </div>,
    document.body,
  )
}
