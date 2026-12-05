import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { Modal } from './Modal'

/** Options for a single confirm() call. */
export interface ConfirmOptions {
  title?: ReactNode
  message?: ReactNode
  confirmLabel?: string
  /** null hides Cancel (an OK-only notice) */
  cancelLabel?: string | null
  /** 'danger' paints the confirm button red — use for deletes/destructive acts. */
  tone?: 'default' | 'danger'
}

type ConfirmFn = (opts?: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn | null>(null)

/** Imperative confirm — the in-app replacement for window.confirm.
 *  `const confirm = useConfirm()` then `if (await confirm({...})) { … }`. */
export function useConfirm(): ConfirmFn {
  const fn = useContext(ConfirmContext)
  if (!fn) throw new Error('useConfirm must be used inside <ConfirmProvider>')
  return fn
}

/** Mount once near the app root. Holds the single shared confirm dialog and
 *  hands a promise-returning confirm() to the whole tree via context. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const resolverRef = useRef<((v: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmFn>((o) => {
    setOpts(o ?? {})
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve
    })
  }, [])

  const settle = (v: boolean) => {
    resolverRef.current?.(v)
    resolverRef.current = null
    setOpts(null)
  }

  const danger = opts?.tone === 'danger'

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={opts != null}
        onClose={() => settle(false)}
        title={opts?.title ?? 'Are you sure?'}
        width="max-w-md"
      >
        {opts?.message != null && opts.message !== '' && (
          <div className="text-sm leading-relaxed text-ink-2">{opts.message}</div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          {opts?.cancelLabel !== null && (
            <button
              type="button"
              onClick={() => settle(false)}
              className="cursor-pointer rounded-lg border border-edge px-4 py-2 text-sm font-semibold text-ink-2 hover:text-ink"
            >
              {opts?.cancelLabel ?? 'Cancel'}
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => settle(true)}
            className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-bold hover:opacity-90 ${
              danger ? 'bg-down text-on-brand' : 'bg-brand text-on-brand'
            }`}
          >
            {opts?.confirmLabel ?? (danger ? 'Delete' : 'Confirm')}
          </button>
        </div>
      </Modal>
    </ConfirmContext.Provider>
  )
}
