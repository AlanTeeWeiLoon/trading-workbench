import { useState } from 'react'
import type { LessonFormula, LessonQuizItem, LessonTable } from '../../types'

/* Blocks for course-style lessons (the QMI course decks): formula cards with
 * their pass rule, comparison / decision tables, and a self-check quiz. Each
 * renders nothing when empty, so ordinary video lessons are unaffected. */

const ACCENT = '#46b3a3' // the Learn module's identity colour

/** A calculation, its pass threshold, and a worked example. */
export function FormulaCards({ formulas }: { formulas: LessonFormula[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {formulas.map((f, i) => (
        <div key={i} className="flex flex-col rounded-xl border border-hairline bg-surface p-4">
          {/* a long rule wraps onto its own line rather than squeezing the name */}
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
            <h4 className="max-w-full shrink-0 font-semibold text-ink">{f.name}</h4>
            {f.rule && (
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-bold"
                style={{ backgroundColor: `${ACCENT}22`, color: ACCENT }}
              >
                {f.rule}
              </span>
            )}
          </div>
          <p className="mt-2 rounded-lg bg-page/70 px-3 py-2 font-mono text-[13px] leading-relaxed text-ink">{f.formula}</p>
          {f.example && (
            <p className="mt-2 text-[12.5px] read-body">
              <span className="font-semibold text-ink-muted">Example · </span>
              {f.example}
            </p>
          )}
          {f.note && <p className="mt-1.5 text-[12px] leading-relaxed text-ink-muted">{f.note}</p>}
        </div>
      ))}
    </div>
  )
}

/** A comparison / decision table; scrolls sideways on its own on a phone. */
export function LessonTableView({ table }: { table: LessonTable }) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-hairline">
        <table className="w-full min-w-[520px] border-collapse text-left text-[12.5px]">
          <thead>
            <tr className="bg-surface">
              {table.columns.map((c, i) => (
                <th
                  key={i}
                  className={`border-b border-hairline px-3 py-2 text-[11px] font-semibold uppercase tracking-wide ${
                    i === 0 ? 'text-ink-muted' : 'text-ink-2'
                  }`}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, ri) => (
              <tr key={ri} className="border-b border-hairline last:border-0 odd:bg-page/40">
                {r.map((cell, ci) => (
                  <td
                    key={ci}
                    className={`px-3 py-2 align-top leading-relaxed ${ci === 0 ? 'font-semibold text-ink' : 'text-ink-2'}`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.note && <p className="text-[12px] text-ink-muted">{table.note}</p>}
    </div>
  )
}

/** Self-check quiz: pick an answer, see right/wrong and why; a score at the end. */
export function LessonQuiz({ items }: { items: LessonQuizItem[] }) {
  const [picked, setPicked] = useState<(number | null)[]>(() => items.map(() => null))
  const answered = picked.filter((p) => p != null).length
  const right = picked.filter((p, i) => p === items[i].answer).length
  return (
    <div className="space-y-3">
      {items.map((q, qi) => {
        const pick = picked[qi]
        const done = pick != null
        return (
          <div key={qi} className="rounded-xl border border-hairline bg-surface p-4">
            <p className="text-[14px] font-semibold leading-snug text-ink">
              <span className="mr-1.5 tabular-nums" style={{ color: ACCENT }}>
                Q{qi + 1}.
              </span>
              {q.question}
            </p>
            <div className="mt-3 grid gap-1.5">
              {q.options.map((o, oi) => {
                const isRight = oi === q.answer
                const isPick = oi === pick
                const tone = !done
                  ? 'border-edge hover:border-ink-muted hover:bg-page/60'
                  : isRight
                    ? 'border-up/60 bg-up/10'
                    : isPick
                      ? 'border-down/60 bg-down/10'
                      : 'border-hairline opacity-60'
                return (
                  <button
                    key={oi}
                    type="button"
                    disabled={done}
                    onClick={() => setPicked((p) => p.map((v, i) => (i === qi ? oi : v)))}
                    className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] text-ink-2 transition ${tone}`}
                  >
                    <span className="mt-px w-4 shrink-0 font-semibold text-ink-muted">{String.fromCharCode(97 + oi)}.</span>
                    <span className="min-w-0 flex-1">{o}</span>
                    {done && isRight && <span className="text-up">✓</span>}
                    {done && isPick && !isRight && <span className="text-down">✗</span>}
                  </button>
                )
              })}
            </div>
            {done && q.explain && (
              <p className="ui-rise mt-2.5 rounded-lg bg-page/60 px-3 py-2 text-[12.5px] read-body">
                <span className={`font-semibold ${pick === q.answer ? 'text-up' : 'text-warn'}`}>
                  {pick === q.answer ? 'Correct. ' : 'Not quite. '}
                </span>
                {q.explain}
              </p>
            )}
          </div>
        )
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-surface/60 px-4 py-2.5 text-[13px]">
        <span className="text-ink-2">
          {answered < items.length ? (
            <>
              {answered} of {items.length} answered
            </>
          ) : (
            <>
              Score{' '}
              <b className={right === items.length ? 'text-up' : 'text-ink'}>
                {right} / {items.length}
              </b>
              {right === items.length ? ' · perfect' : ''}
            </>
          )}
        </span>
        {answered > 0 && (
          <button
            type="button"
            onClick={() => setPicked(items.map(() => null))}
            className="rounded-full border border-edge px-2.5 py-0.5 text-[11.5px] text-ink-2 hover:border-ink-muted hover:text-ink"
          >
            Try Again
          </button>
        )}
      </div>
    </div>
  )
}
