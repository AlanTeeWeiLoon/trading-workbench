import { useEffect, useState } from 'react'
import { checkQmi, getQmiStored } from '../../api/client'
import type { QmiResult } from '../../types'
import { CheckButton, CheckPrompt } from '../ui/CheckButton'
import { ErrorNote } from '../ui/ErrorNote'
import { SkeletonBar } from '../ui/Skeleton'
import { QmiCard } from './QmiCard'

/** The stock page's QMI 7-Step panel. On demand: it shows the last saved
 *  result (no moomoo call) and checks again only when the user presses Check
 *  (a first check reads ~10 years of statements, about 20 s). */
export function QmiPanel({ code }: { code: string }) {
  const [r, setR] = useState<QmiResult | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setR(null)
    setErr(null)
    setLoaded(false)
    getQmiStored(code)
      .then((x) => live && setR(x))
      .catch(() => {})
      .finally(() => live && setLoaded(true))
    return () => {
      live = false
    }
  }, [code])

  const check = () => {
    setBusy(true)
    setErr(null)
    checkQmi(code)
      .then(setR)
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false))
  }

  if (!loaded) return <SkeletonBar className="h-16 w-full" />
  if (!r)
    return (
      <div className="space-y-2">
        <CheckPrompt
          busy={busy}
          onClick={check}
          text={
            busy ? 'Reading 10 years of statements from moomoo…' : ''
          }
        />
        {err && <ErrorNote tone="muted">QMI check failed: {err}</ErrorNote>}
      </div>
    )
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-muted">
        <span>Last checked {r.checked_at.slice(0, 16).replace('T', ' ')}</span>
        <CheckButton busy={busy} onClick={check} label="Re-check" title="Check again with today's price and the latest statements" />
      </div>
      {err && <ErrorNote tone="muted">QMI check failed: {err}</ErrorNote>}
      <QmiCard r={r} onChange={setR} />
    </div>
  )
}
