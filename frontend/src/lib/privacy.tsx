import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useAccount } from './account'

/* Real-account privacy: the live account's money is HIDDEN by default.
 *
 * Every place that shows account money (assets, cash, P&L, quantities, cost)
 * is marked `data-private`; while the Real account is showing and the amounts
 * aren't unlocked, index.css hides the numbers inside those regions
 * (html[data-real-mask]): single numbers become ••••, whole tables blur. Unlocking takes the PIN and lasts for THIS browser
 * tab: it's kept in sessionStorage, so a refresh stays unlocked but a new tab,
 * a new window or another device starts hidden again. Paper is never hidden.
 *
 * This guards against a glance over your shoulder or a screen share, not an
 * attacker: the data still reaches the browser. The PIN is fixed for now
 * (REAL_PIN); a way to change it is in docs/ROADMAP.md → Privacy. */

const KEY = 'privacy.realShown'
export const REAL_PIN = '000000'
export const PIN_LENGTH = REAL_PIN.length

/** What counts as a masked number inside a `data-private` region. Kept in step
 *  with the selector in index.css (clicking one asks for the PIN). */
export const MASKED_SELECTOR = '.tabular-nums, [data-money], .recharts-text, .recharts-tooltip-wrapper, b, strong'

const read = () => {
  try {
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
let shown = read()
let prompting = false
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

function setShown(v: boolean) {
  shown = v
  try {
    if (v) sessionStorage.setItem(KEY, '1')
    else sessionStorage.removeItem(KEY)
  } catch {
    /* storage blocked: lasts until the page reloads */
  }
  emit()
}

/** Whether the real amounts are unlocked in this tab. */
export const useRealShown = () => useSyncExternalStore(subscribe, () => shown)
const usePrompting = () => useSyncExternalStore(subscribe, () => prompting)

/** True while numbers should be hidden: the Real account is showing and locked. */
export function useRealMasked() {
  const { account } = useAccount()
  const isShown = useRealShown()
  return account === 'real' && !isShown
}

/** Open the PIN prompt (no-op if already unlocked). */
export function requestRealReveal() {
  if (shown) return
  prompting = true
  emit()
}
export function hideRealAmounts() {
  setShown(false)
}
const closePrompt = () => {
  prompting = false
  emit()
}
/** Check a PIN; unlocks this tab when it matches. */
export function unlockReal(pin: string): boolean {
  if (pin !== REAL_PIN) return false
  prompting = false
  setShown(true)
  return true
}

/** Mounted once (inside AccountProvider): drives the html flag, turns a tap on a
 *  hidden number into the PIN prompt, and renders the prompt. */
export function RealPrivacy() {
  const masked = useRealMasked()
  const open = usePrompting()
  useEffect(() => {
    const el = document.documentElement
    if (masked) el.setAttribute('data-real-mask', '')
    else el.removeAttribute('data-real-mask')
  }, [masked])
  useEffect(() => {
    if (!masked) return
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (!t?.closest?.('[data-private]')) return
      if (!t.closest(MASKED_SELECTOR) && !t.closest('[data-private-all]')) return
      if (t.closest('[data-money-only]') && !t.closest('[data-money]')) return
      // a hidden number inside a link row: unlock first, don't navigate
      e.preventDefault()
      e.stopPropagation()
      requestRealReveal()
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [masked])
  return open ? <PinPrompt /> : null
}

function PinPrompt() {
  const [pin, setPin] = useState('')
  const [bad, setBad] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closePrompt()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const change = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, PIN_LENGTH)
    setPin(digits)
    if (digits.length === PIN_LENGTH && !unlockReal(digits)) {
      setBad((n) => n + 1)
      window.setTimeout(() => setPin(''), 380)
    }
  }
  return createPortal(
    <div
      className="ui-fade fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && closePrompt()}
      role="presentation"
    >
      <div role="dialog" aria-modal="true" aria-labelledby="pin-title" className="ui-pop w-full max-w-[22rem] rounded-2xl border border-edge bg-surface p-5 shadow-2xl">
        <div className="flex flex-col items-center text-center">
          <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand/15 text-brand ring-1 ring-inset ring-brand/30">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 11V8a6 6 0 0112 0v3M5 11h14v10H5zM12 15v2" />
            </svg>
          </span>
          <h2 id="pin-title" className="text-base font-semibold text-ink">
            Show Real Account Amounts
          </h2>
          <p className="mt-1 text-[12.5px] text-ink-muted">Enter your PIN. They stay shown in this browser tab until you hide them.</p>
        </div>
        <label className="relative mt-4 block cursor-text" onClick={() => input.current?.focus()}>
          <input
            ref={input}
            value={pin}
            onChange={(e) => change(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={PIN_LENGTH}
            aria-label="PIN"
            aria-invalid={bad > 0}
            className="absolute inset-0 h-full w-full opacity-0"
          />
          <div key={bad} className={`flex justify-center gap-2 ${bad ? 'pin-shake' : ''}`} aria-hidden>
            {Array.from({ length: PIN_LENGTH }, (_, i) => {
              const filled = i < pin.length
              const active = i === pin.length
              return (
                <span
                  key={i}
                  className={`flex h-12 w-10 items-center justify-center rounded-xl border text-xl font-bold transition ${
                    bad && pin.length === PIN_LENGTH
                      ? 'border-down/70 bg-down/10'
                      : filled
                        ? 'border-brand/60 bg-brand/10'
                        : active
                          ? 'border-brand/70 bg-page ring-2 ring-brand/25'
                          : 'border-edge bg-page'
                  }`}
                >
                  {filled && <span className="h-2.5 w-2.5 rounded-full bg-ink" />}
                </span>
              )
            })}
          </div>
        </label>
        <p className={`mt-3 h-4 text-center text-[12px] ${bad ? 'text-down' : 'text-ink-muted'}`} role="status">
          {bad ? 'Wrong PIN, try again.' : ''}
        </p>
        <div className="mt-2 flex justify-center">
          <button type="button" onClick={closePrompt} className="cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-semibold text-ink-muted hover:bg-page hover:text-ink">
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The show / hide control: an eye that asks for the PIN to show, and hides at once. */
export function RealAmountsToggle({ variant = 'chip' }: { variant?: 'chip' | 'icon' | 'row' }) {
  const isShown = useRealShown()
  const { account } = useAccount()
  const onClick = () => (isShown ? hideRealAmounts() : requestRealReveal())
  const label = isShown ? 'Hide Real Amounts' : 'Show Real Amounts'
  const eye = (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {isShown ? (
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z" />
      ) : (
        <path d="M3 3l18 18M10.6 5.1A9.6 9.6 0 0112 5c6.4 0 10 7 10 7a17 17 0 01-3.2 4M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.6 9.6 0 004.4-1.1M9.9 9.9a3 3 0 004.2 4.2" />
      )}
    </svg>
  )
  if (variant === 'icon')
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={isShown}
        aria-label={label}
        title={`${label}${account === 'real' ? '' : ' (applies when the Real account is showing)'}`}
        className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-surface ${isShown ? 'text-ink-muted hover:text-ink' : 'text-brand'}`}
      >
        {eye}
      </button>
    )
  if (variant === 'row')
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={isShown}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
          isShown ? 'border-edge text-ink-2 hover:text-ink' : 'border-brand/50 bg-brand/10 text-brand hover:bg-brand/20'
        }`}
      >
        {eye}
        {label}
      </button>
    )
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isShown}
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
        isShown ? 'border-edge text-ink-muted hover:text-ink' : 'border-brand/50 bg-brand/10 text-brand hover:bg-brand/20'
      }`}
    >
      {eye}
      {isShown ? 'Shown' : 'Hidden'}
    </button>
  )
}
