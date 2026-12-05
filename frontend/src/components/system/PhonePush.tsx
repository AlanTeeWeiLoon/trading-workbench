import { useEffect, useRef, useState } from 'react'
import { currentPush, disablePush, enablePush, pushSupport, testPush, updatePushKinds } from '../../lib/push'

/* Preferences → Daily Review → Phone Notifications: turn real push
 * notifications on or off for THIS device. The kinds are the same switches as
 * the Activity reminder above; the backend sends them with the app closed. */

const WHY: Record<string, string> = {
  insecure: 'Open the app on its HTTPS address (the Tailscale URL) to turn these on. Plain http and the dev server can’t receive pushes.',
  'no-sw': 'This browser has no service worker, so it can’t receive pushes.',
  'ios-browser': 'On iPhone, pushes only reach the Home Screen app: open the HTTPS URL in Safari → Share → Add to Home Screen, then turn this on from there.',
  unsupported: 'This browser can’t receive push notifications.',
}

export function PhonePush({ kinds }: { kinds: string[] }) {
  const support = pushSupport()
  const [state, setState] = useState<{ endpoint: string; onServer: boolean } | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const kindsKey = kinds.join(',')
  const first = useRef(true)

  useEffect(() => {
    if (support !== 'ok') return
    currentPush()
      .then(setState)
      .catch(() => setState(null))
  }, [support])

  // a changed kind switch also updates what this device is sent
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (state?.onServer) updatePushKinds(kinds).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindsKey])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }
  const on = !!state?.onServer
  const btn =
    'cursor-pointer rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <div className="mt-4 rounded-xl border border-hairline bg-page/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand/15 text-brand">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-ink">Phone Notifications</div>
          <div className="text-[11.5px] text-ink-muted">
            The switches above, sent to this device as real notifications, even with the app closed (checked every 5 minutes while the PC is on).
          </div>
        </div>
        {support === 'ok' && state !== undefined && (
          <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${on ? 'bg-up/15 text-up' : 'bg-page text-ink-muted'}`}>
            {on ? 'On For This Device' : 'Off'}
          </span>
        )}
      </div>
      {support !== 'ok' ? (
        <p className="mt-2 text-[12px] text-ink-2">{WHY[support]}</p>
      ) : (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {!on ? (
            <button
              type="button"
              disabled={busy || kinds.length === 0}
              onClick={() =>
                run(async () => {
                  const endpoint = await enablePush(kinds)
                  setState({ endpoint, onServer: true })
                  setMsg({ tone: 'ok', text: 'On. Send a test to check it arrives.' })
                })
              }
              className={`${btn} border-brand/50 bg-brand/15 text-brand hover:bg-brand/25`}
              title={kinds.length === 0 ? 'Turn on at least one kind above' : undefined}
            >
              Turn On For This Device
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const ok = await testPush(state!.endpoint)
                    setMsg(ok ? { tone: 'ok', text: 'Sent. It should arrive in a few seconds.' } : { tone: 'err', text: 'The push service refused it. Turn notifications off and on again.' })
                  })
                }
                className={`${btn} border-hairline text-ink-2 hover:border-edge`}
              >
                Send Test
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await disablePush()
                    setState(null)
                    setMsg({ tone: 'ok', text: 'Off for this device.' })
                  })
                }
                className={`${btn} border-hairline text-ink-muted hover:border-down/50 hover:text-down`}
              >
                Turn Off
              </button>
            </>
          )}
        </div>
      )}
      {msg && <p className={`mt-2 text-[12px] ${msg.tone === 'ok' ? 'text-up' : 'text-warn'}`}>{msg.text}</p>}
    </div>
  )
}
