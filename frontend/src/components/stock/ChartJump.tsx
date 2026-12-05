import { useEffect, useState } from 'react'
import { FloatPill, FloatSlot } from '../layout/FloatStack'

/** "Back to the chart" in the bottom-right floating column (layout/FloatStack),
 *  between Lens and the Orders button. Hidden until you've scrolled past the
 *  price chart; then one tap glides back to it. */
export function ChartJump({ code }: { code: string }) {
  const [show, setShow] = useState(false)

  useEffect(() => {
    let raf = 0
    const check = () => {
      raf = 0
      const el = document.querySelector<HTMLElement>(`[data-page-chart="${CSS.escape(code)}"]`)
      // shown once you've scrolled PAST the chart (it's gone above the fold)
      setShow(!!el && el.getBoundingClientRect().bottom < 120)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check)
    }
    check()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [code])

  const go = () => {
    const el = document.querySelector<HTMLElement>(`[data-page-chart="${CSS.escape(code)}"]`)
    if (!el) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  }

  if (!show) return null
  return (
    <FloatSlot name="chart">
      <div className="ui-pop">
        <FloatPill
          onClick={go}
          ariaLabel="Back to the price chart"
          label="Chart"
          icon={
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
              <path d="M5 4v12M10 6v9M15 3v10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
              <rect x="3.5" y="7" width="3" height="6" rx="0.8" fill="var(--color-up)" />
              <rect x="8.5" y="8.5" width="3" height="4.5" rx="0.8" fill="var(--color-down)" />
              <rect x="13.5" y="5" width="3" height="5.5" rx="0.8" fill="var(--color-up)" />
            </svg>
          }
        />
      </div>
    </FloatSlot>
  )
}
