import { useSyncExternalStore } from 'react'

// A tiny global toast store. Lives at module scope so background jobs (funnel
// scan / backtest) can notify from outside the React tree — e.g. after the user
// has navigated to another page. `<ToastHost/>` renders them once at the App
// root; `pushToast(...)` can be called from anywhere, including the stores.

export type ToastTone = 'info' | 'success' | 'error'
export interface Toast {
  id: number
  message: string
  tone: ToastTone
  href?: string // optional hash link (e.g. '#/strategies') the toast navigates to
  /** one inline button (e.g. Undo); pressing it runs `run` and closes the toast */
  action?: { label: string; run: () => void }
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

export function pushToast(
  message: string,
  opts: { tone?: ToastTone; href?: string; timeout?: number; action?: Toast['action'] } = {},
): number {
  const id = nextId++
  toasts = [...toasts, { id, message, tone: opts.tone ?? 'info', href: opts.href, action: opts.action }]
  emit()
  const timeout = opts.timeout ?? 7000
  if (timeout > 0) setTimeout(() => dismissToast(id), timeout)
  return id
}

function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getSnapshot = () => toasts

const TONE: Record<ToastTone, string> = {
  info: 'border-edge',
  success: 'border-up/50',
  error: 'border-down/50',
}
const DOT: Record<ToastTone, string> = {
  info: 'bg-ink-muted',
  success: 'bg-up',
  error: 'bg-down',
}

/** Fixed bottom-right stack of toasts. Rendered once at the App root. */
export function ToastHost() {
  const items = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (items.length === 0) return null
  return (
    <div data-toast-host className="fixed bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] right-[4.5rem] z-[60] flex w-80 max-w-[calc(100vw-5.5rem)] flex-col gap-2 md:right-[5.5rem] lg:bottom-6">
      {items.map((t) => {
        const body = (
          <>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[t.tone]}`} />
            <span className="min-w-0 flex-1 text-sm leading-snug text-ink">{t.message}</span>
            {t.action && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  t.action!.run()
                  dismissToast(t.id)
                }}
                className="shrink-0 cursor-pointer rounded-md px-1.5 text-sm font-semibold text-brand hover:bg-brand/10"
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                dismissToast(t.id)
              }}
              title="Dismiss"
              className="cursor-pointer rounded px-1 text-ink-muted hover:text-ink"
            >
              ✕
            </button>
          </>
        )
        // toast-in: rises from below into place (index.css, reduced-motion safe)
        const cls = `toast-in flex items-start gap-2 rounded-xl border ${TONE[t.tone]} bg-surface px-3 py-2.5 shadow-xl`
        return t.href ? (
          <a key={t.id} href={t.href} onClick={() => dismissToast(t.id)} className={`${cls} hover:border-ink-muted`}>
            {body}
          </a>
        ) : (
          <div key={t.id} className={cls}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
