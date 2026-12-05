import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/* One up/down stepper for every number box in the app.
 *
 * The browser's own spin buttons are hidden in index.css (they're a grey OS
 * widget that matches nothing). Mounted once (App), like TitleTooltips: when
 * the pointer is over, or focus is in, an enabled `input[type=number]`, a slim
 * themed ▲/▼ pair is drawn over its right edge. A click steps the value by the
 * input's `step` (or, for step="any" / none, by the last decimal place of the
 * current value), clamped to min/max, and is written through the native value
 * setter + an `input` event so React's onChange fires exactly as if typed.
 * Hold to repeat. Touch is left alone: phones bring up a number keypad. No
 * per-input changes needed, so every existing and future number box gets it. */

const W = 18

type Box = { el: HTMLInputElement; rect: DOMRect }

const numberInput = (n: EventTarget | null): HTMLInputElement | null => {
  if (!(n instanceof HTMLInputElement) || n.type !== 'number') return null
  if (n.disabled || n.readOnly || n.dataset.noStepper != null) return null
  return n
}

function decimals(s: string): number {
  const i = s.indexOf('.')
  return i < 0 ? 0 : s.length - i - 1
}

function stepOnce(el: HTMLInputElement, dir: 1 | -1) {
  const raw = el.value
  const stepAttr = el.getAttribute('step')
  const fixed = stepAttr && stepAttr !== 'any' && Number(stepAttr) > 0 ? Number(stepAttr) : null
  const step = fixed ?? (raw ? 10 ** -decimals(raw) : 1)
  const min = el.min !== '' ? Number(el.min) : -Infinity
  const max = el.max !== '' ? Number(el.max) : Infinity
  let v = raw === '' ? (Number.isFinite(min) ? min : 0) : Number(raw)
  if (!Number.isFinite(v)) return
  v = raw === '' && Number.isFinite(min) ? v : v + dir * step
  v = Math.min(max, Math.max(min, v))
  const places = Math.max(decimals(String(step)), raw ? decimals(raw) : 0)
  const next = v.toFixed(Math.min(places, 10))
  if (next === raw) return
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(el, next)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

export function NumberSteppers() {
  const [box, setBox] = useState<Box | null>(null)
  const overStepper = useRef(false)
  const repeat = useRef<{ t?: number; i?: number }>({})

  useEffect(() => {
    if (window.matchMedia('(hover: none)').matches) return
    let hovered: HTMLInputElement | null = null
    const show = (el: HTMLInputElement | null) =>
      setBox(el && el.isConnected ? { el, rect: el.getBoundingClientRect() } : null)
    const current = () => (document.activeElement && numberInput(document.activeElement)) || hovered
    const over = (e: PointerEvent) => {
      const el = numberInput(e.target)
      if (el) {
        hovered = el
        show(el)
      }
    }
    const out = (e: PointerEvent) => {
      if (!numberInput(e.target)) return
      hovered = null
      // let the pointer cross onto the stepper before deciding
      window.setTimeout(() => {
        if (!overStepper.current) show(current())
      }, 30)
    }
    const focusIn = (e: FocusEvent) => {
      const el = numberInput(e.target)
      if (el) show(el)
    }
    const focusOut = () =>
      window.setTimeout(() => {
        if (!overStepper.current) show(current())
      }, 0)
    let raf = 0
    const reflow = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setBox((b) => (b && b.el.isConnected && !b.el.disabled ? { el: b.el, rect: b.el.getBoundingClientRect() } : null)))
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    window.addEventListener('scroll', reflow, true)
    window.addEventListener('resize', reflow)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
      window.removeEventListener('scroll', reflow, true)
      window.removeEventListener('resize', reflow)
      cancelAnimationFrame(raf)
    }
  }, [])

  const stop = () => {
    window.clearTimeout(repeat.current.t)
    window.clearInterval(repeat.current.i)
    repeat.current = {}
  }
  useEffect(() => stop, [])

  if (!box || box.rect.width < 48 || box.rect.height < 16) return null
  const { el, rect } = box
  const h = rect.height - 4
  const press = (dir: 1 | -1) => (e: React.PointerEvent) => {
    e.preventDefault() // keep focus (and the caret) in the input
    if (e.button !== 0) return
    stepOnce(el, dir)
    stop()
    repeat.current.t = window.setTimeout(() => {
      repeat.current.i = window.setInterval(() => stepOnce(el, dir), 60)
    }, 380)
  }
  const btn =
    'num-step-btn flex flex-1 cursor-pointer items-center justify-center text-ink-muted transition-colors hover:bg-edge hover:text-ink active:bg-brand/20 active:text-brand'
  return createPortal(
    <div
      className="num-stepper fixed z-[1000] flex flex-col overflow-hidden rounded-[5px] border border-hairline bg-surface"
      style={{ left: rect.right - W - 3, top: rect.top + 2, width: W, height: h }}
      onPointerEnter={() => (overStepper.current = true)}
      onPointerLeave={() => {
        overStepper.current = false
        stop()
        window.setTimeout(() => {
          const active = document.activeElement === el
          if (!active && !el.matches(':hover')) setBox(null)
        }, 30)
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      aria-hidden
    >
      <button type="button" tabIndex={-1} className={btn} onPointerDown={press(1)} aria-label="Increase">
        <svg viewBox="0 0 10 6" width={8} height={5} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.5 4.8 5 1.4l3.5 3.4" />
        </svg>
      </button>
      <span className="h-px shrink-0 bg-hairline" />
      <button type="button" tabIndex={-1} className={btn} onPointerDown={press(-1)} aria-label="Decrease">
        <svg viewBox="0 0 10 6" width={8} height={5} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
          <path d="M1.5 1.2 5 4.6l3.5-3.4" />
        </svg>
      </button>
    </div>,
    document.body,
  )
}
