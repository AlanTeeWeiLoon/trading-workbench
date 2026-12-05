import { useEffect, useMemo, useRef, useState } from 'react'
import { createAlert, getQuotes, updateAlert } from '../../api/client'
import { displayCode, money, withMarket } from '../../lib/format'
import { CANNOT_WRITE_HINT, useCanWrite } from '../../lib/pwa'
import type { Alert, AlertChange } from '../../types'
import { ErrorNote } from '../ui/ErrorNote'
import { Modal } from '../ui/Modal'

/* Create or edit one moomoo price reminder.
 *
 * The app writes this straight to moomoo, so the reminder fires on your phone
 * exactly as one set in the app itself does — the dashboard is not keeping a
 * private copy that only works while it is open.
 *
 * The percentage shortcuts are lifted from how StockCharts' alert workbench
 * does it, and they earn their place here for a reason the desktop version
 * doesn't have: setting "5% below" on a phone otherwise means doing arithmetic
 * on a $1,064 stock with a number pad in the way.
 */

const TYPES: { value: string; label: string; hint: string }[] = [
  { value: 'PRICE_DOWN', label: 'Price ≤', hint: 'fires when it falls to the level' },
  { value: 'PRICE_UP', label: 'Price ≥', hint: 'fires when it rises to the level' },
  { value: 'BID_PRICE_UP', label: 'Bid ≥', hint: 'best bid rises to the level' },
  { value: 'ASK_PRICE_DOWN', label: 'Ask ≤', hint: 'best ask falls to the level' },
]

const FREQS: { value: string; label: string }[] = [
  { value: 'ONCE', label: 'Once' },
  { value: 'ONCE_A_DAY', label: 'Once a day' },
  { value: 'ALWAYS', label: 'Every time' },
]

const OFFSETS = [-10, -5, -2, 2, 5, 10]

export type AlertDraft = {
  code: string
  name?: string | null
  last?: number | null
  /** Present when editing an existing reminder. */
  existing?: Alert
  /** Pre-filled by a suggestion. */
  value?: number
  reminder_type?: string
  note?: string
}

/* One-tap notes: the terms alerts are usually labelled with (Support alone
 * is on most of them), so nobody types them again. A tap adds the term (joined
 * with ' · ' to what's there), a second tap takes it out. */
const NOTE_CHIPS = ['Support', 'Resistance', 'Breakout', 'Breakdown', 'Buy Zone', 'Add', 'Take Profit', 'Stop Loss', 'Fair Value']
const SEP = ' · '
const parts = (note: string) => note.split(SEP).map((x) => x.trim()).filter(Boolean)
const hasTerm = (note: string, t: string) => parts(note).some((x) => x.toLowerCase() === t.toLowerCase())
const toggleTerm = (note: string, t: string) =>
  hasTerm(note, t)
    ? parts(note).filter((x) => x.toLowerCase() !== t.toLowerCase()).join(SEP)
    : [...parts(note), t].join(SEP)

export function AlertEditor({
  draft,
  onClose,
  onSaved,
}: {
  draft: AlertDraft | null
  onClose: () => void
  /** The write moomoo accepted — the page applies it in place and toasts it. */
  onSaved: (change: AlertChange) => void
}) {
  const canWrite = useCanWrite()
  const editing = draft?.existing
  const [type, setType] = useState('PRICE_DOWN')
  const [freq, setFreq] = useState('ONCE')
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set once the user picks a condition themselves; until then a NEW alert's
  // Price ≤ / ≥ follows the trigger price (below the last price → ≤, above → ≥).
  const typePicked = useRef(false)
  // Only used on the "+ New Alert" path, where no ticker came with the draft.
  const [symbol, setSymbol] = useState('')
  const [looked, setLooked] = useState<{ code: string; last: number | null } | null>(null)

  // Reset every time a different alert (or a new one) is opened, rather than
  // on mount — the modal instance is reused across rows.
  useEffect(() => {
    if (!draft) return
    setType(draft.reminder_type ?? editing?.reminder_type ?? 'PRICE_DOWN')
    setFreq(editing?.freq ?? 'ONCE')
    setValue(
      draft.value != null
        ? String(draft.value)
        : editing?.value != null
          ? String(editing.value)
          : '',
    )
    setNote(draft.note ?? editing?.note ?? '')
    setSymbol('')
    setLooked(null)
    setError(null)
    typePicked.current = false
  }, [draft, editing])

  const code = draft?.code || looked?.code || ''
  const needsTicker = !draft?.code
  const last = draft?.last ?? editing?.last_price ?? looked?.last ?? null
  const numeric = Number(value)
  const valid = value.trim() !== '' && Number.isFinite(numeric) && numeric > 0
  useEffect(() => {
    if (editing || typePicked.current || !valid || !last || numeric === last) return
    setType((t) => (t === 'PRICE_UP' || t === 'PRICE_DOWN' ? (numeric < last ? 'PRICE_DOWN' : 'PRICE_UP') : t))
  }, [editing, valid, numeric, last])
  const distance = useMemo(
    () => (valid && last ? ((numeric - last) / last) * 100 : null),
    [valid, numeric, last],
  )

  if (!draft) return null

  /* Quote the typed symbol before arming anything.
   *
   * Two jobs, and the second is the important one: it fills in the last price
   * so the ± shortcuts and the distance line work, and it proves the code
   * actually exists. Without it a typo becomes a reminder on a ticker that
   * never fires, sitting in the list looking perfectly healthy. */
  const lookup = async () => {
    const full = withMarket(symbol.trim().toUpperCase())
    if (!full || full === 'US.') return
    setBusy(true)
    setError(null)
    try {
      const quotes = await getQuotes([full])
      const hit = quotes[0]
      if (!hit || hit.last_price == null) {
        setError(`No quote for ${displayCode(full)} — check the symbol.`)
        setLooked(null)
        return
      }
      setLooked({ code: full, last: hit.last_price })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (!valid || !code) return
    setBusy(true)
    setError(null)
    try {
      let change: AlertChange
      if (editing?.key) {
        await updateAlert(editing.key, code, {
          value: numeric,
          note,
          freq,
          // Required: moomoo's MODIFY rewrites the reminder wholesale, so the
          // type has to be restated or it is lost.
          reminder_type: type,
        })
        change = {
          kind: 'patched',
          alert: editing,
          patch: { value: numeric, note: note || null, freq, reminder_type: type },
        }
      } else {
        const made = await createAlert({ code, reminder_type: type, freq, value: numeric, note })
        // The create response is moomoo's view of the reminder, which has no
        // company name and no quote; fill both from what this dialog already
        // knows so the new row reads properly before the page's refresh lands.
        change = {
          kind: 'added',
          alert: { ...made, name: made.name ?? draft.name ?? null, last_price: made.last_price ?? last },
        }
      }
      onSaved(change)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-md"
      title={`${editing ? 'Edit' : 'New'} alert${code ? ` · ${displayCode(code)}` : ''}`}
      subtitle={
        last != null ? (
          <>
            Last traded <span className="font-semibold text-ink-2">{money(last)}</span>
            {draft.name ? ` · ${draft.name}` : ''}
          </>
        ) : (
          (draft.name ?? undefined)
        )
      }
    >
      <div className="space-y-4">
        {needsTicker && (
          <div>
            <label
              htmlFor="alert-symbol"
              className="mb-1.5 block text-[12px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Ticker
            </label>
            <div className="flex gap-2">
              <input
                id="alert-symbol"
                value={symbol}
                autoFocus
                onChange={(e) => setSymbol(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void lookup()
                }}
                placeholder="NVDA"
                className="w-full rounded-lg border border-hairline bg-page px-3 py-2 text-sm font-semibold uppercase text-ink placeholder:font-normal placeholder:normal-case placeholder:text-ink-muted"
              />
              <button
                type="button"
                onClick={() => void lookup()}
                disabled={!symbol.trim() || busy}
                className="shrink-0 cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? '…' : 'Find'}
              </button>
            </div>
            {looked && (
              <p className="mt-1.5 text-xs text-ink-muted">
                {displayCode(looked.code)} · last{' '}
                <span className="font-semibold text-ink-2">{money(looked.last)}</span>
              </p>
            )}
          </div>
        )}

        <div>
          <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
            Condition
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={type === t.value}
                title={t.hint}
                onClick={() => {
                  typePicked.current = true
                  setType(t.value)
                }}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  type === t.value
                    ? 'border-brand/50 bg-brand/10 text-brand'
                    : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="alert-price"
            className="mb-1.5 block text-[12px] font-medium uppercase tracking-wider text-ink-muted"
          >
            Trigger price
          </label>
          <input
            id="alert-price"
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-page px-3 py-2 text-base font-semibold tabular-nums text-ink"
          />
          {last != null && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {OFFSETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setValue((last * (1 + pct / 100)).toFixed(2))}
                  className="cursor-pointer rounded-full border border-hairline px-2 py-0.5 text-[11px] font-semibold text-ink-muted hover:border-edge hover:text-ink"
                >
                  {pct > 0 ? '+' : ''}
                  {pct}%
                </button>
              ))}
            </div>
          )}
          {distance != null && (
            <p className="mt-1.5 text-xs text-ink-muted">
              {Math.abs(distance) < 0.05
                ? 'At the current price — this would fire immediately.'
                : `${distance > 0 ? '+' : ''}${distance.toFixed(1)}% from the last trade`}
            </p>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wider text-ink-muted">
            Repeat
          </p>
          <div className="inline-flex rounded-full border border-hairline bg-surface p-0.5 text-xs">
            {FREQS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={freq === f.value}
                onClick={() => setFreq(f.value)}
                className={`cursor-pointer rounded-full px-2.5 py-0.5 font-semibold ${
                  freq === f.value ? 'bg-edge text-ink' : 'text-ink-muted hover:text-ink-2'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="alert-note"
            className="mb-1.5 block text-[12px] font-medium uppercase tracking-wider text-ink-muted"
          >
            Note <span className="normal-case tracking-normal">(optional)</span>
          </label>
          <input
            id="alert-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
            placeholder="Why this level matters"
            className="w-full rounded-lg border border-hairline bg-page px-3 py-2 text-sm text-ink placeholder:text-ink-muted"
          />
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick notes">
            {NOTE_CHIPS.map((t) => {
              const on = hasTerm(note, t)
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setNote((n) => toggleTerm(n, t).slice(0, 120))}
                  className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition ${
                    on
                      ? 'border-brand/60 bg-brand/15 text-brand'
                      : 'border-hairline text-ink-2 hover:border-edge hover:text-ink'
                  }`}
                >
                  {t}
                </button>
              )
            })}
          </div>
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}
        {!canWrite && <ErrorNote>{CANNOT_WRITE_HINT}.</ErrorNote>}

        <div className="flex justify-end gap-2 border-t border-hairline pt-3">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-edge px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!valid || busy || !canWrite || !code}
            title={canWrite ? undefined : CANNOT_WRITE_HINT}
            className="cursor-pointer rounded-lg border border-brand/50 bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add alert'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
