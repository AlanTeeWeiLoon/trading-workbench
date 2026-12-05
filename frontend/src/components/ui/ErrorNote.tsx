import { useState } from 'react'

/** Consistent inline error / notice banner used across the app.
 *
 *  tone='error' (default) — a red-tinted box with a warning glyph for failures
 *  (fetch errors, quota trips). tone='muted' — a soft neutral note for
 *  "data unavailable" cases that are expected (ETFs with no financials, etc.).
 *  `onRetry` adds a Retry button (the read also retries by itself — usePolling
 *  / useCachedResource back off 10 s, 20 s, 40 s … after a failure). */
export function ErrorNote({
  children,
  tone = 'error',
  className = '',
  onRetry,
}: {
  children: React.ReactNode
  tone?: 'error' | 'muted'
  className?: string
  onRetry?: () => unknown
}) {
  const isErr = tone === 'error'
  const [busy, setBusy] = useState(false)
  const retry = async () => {
    if (!onRetry || busy) return
    setBusy(true)
    try {
      await onRetry()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      role={isErr ? 'alert' : undefined}
      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
        isErr
          ? 'border-down/30 bg-down/10 text-down'
          : 'border-hairline bg-page/40 text-ink-muted'
      } ${className}`}
    >
      <svg
        viewBox="0 0 16 16"
        className="mt-[1px] h-3.5 w-3.5 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.5" />
        {isErr ? (
          <>
            <path d="M8 4.75v3.75" strokeLinecap="round" />
            <circle cx="8" cy="11.2" r="0.7" fill="currentColor" stroke="none" />
          </>
        ) : (
          <>
            <path d="M8 7.5v3.75" strokeLinecap="round" />
            <circle cx="8" cy="4.9" r="0.7" fill="currentColor" stroke="none" />
          </>
        )}
      </svg>
      <span className="min-w-0 flex-1 leading-snug">{children}</span>
      {onRetry && (
        <button
          type="button"
          onClick={() => void retry()}
          disabled={busy}
          className={`-my-0.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition disabled:cursor-default disabled:opacity-60 ${
            isErr ? 'border-down/40 hover:bg-down/15' : 'border-edge text-ink-2 hover:text-ink'
          }`}
        >
          <svg viewBox="0 0 16 16" className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3.2h-3.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {busy ? 'Retrying' : 'Retry'}
        </button>
      )}
    </div>
  )
}
