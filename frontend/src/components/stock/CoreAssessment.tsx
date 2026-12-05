import { useCallback, useEffect, useRef, useState } from 'react'
import { askQuestion, deleteAsk, getAsk, getAskHistory, getAskQuestions, getAskStatus, getCoreScore } from '../../api/client'
import type { AskAnswer, AskEvidence, AskLens, AskQuestions, AskResult, AskStatus, CoreScore, CoreScoreInput, EarningsAnswer } from '../../types'
import { isEarningsAnswer } from '../../types'
import { InfoTip } from '../ui/Tooltip'
import { ExpandIcon } from '../ui/Disclosure'

/* Ask About a Stock: type a question, get a Core Assessment card back.
 *
 * Answered by Claude through the user's OWN Claude subscription (Claude Code
 * run headless on this PC) - no API key, nothing billed. The backend gives it
 * no tools and only this ticker's public market data, and checks the answer:
 * the tiles show the app's own values and any sentence with a number the data
 * can't back is removed. See backend/app/services/ask_service.py. */

export const SUGGESTIONS = [
  "What's driving it right now?",
  'Is the setup worth watching?',
  'What are the risks into earnings?',
  'How does the valuation look?',
]

const LENS_META: Record<AskLens['key'], { title: string; grad: [string, string]; id: string }> = {
  technicals: { title: 'Technicals', grad: ['#7cc0ff', '#2a62b8'], id: 'ca-blue' },
  fundamentals: { title: 'Fundamentals', grad: ['#ffd57a', '#b9801c'], id: 'ca-gold' },
  catalysts: { title: 'Catalysts', grad: ['#5fe08f', '#0b8f0b'], id: 'ca-green' },
}

const LABEL_TONE: Record<AskLens['label'], string> = {
  Strong: 'text-up',
  Constructive: 'text-[#5fe08f]',
  Neutral: 'text-ink-2',
  Weak: 'text-warn',
  Negative: 'text-down',
  'No Data': 'text-ink-muted',
}

export const STANCE: Record<AskAnswer['stance'], { color: string; text: string; dir: number }> = {
  Bullish: { color: '#22c55e', text: 'text-up', dir: 1 },
  'Leaning Bullish': { color: '#5fe08f', text: 'text-[#5fe08f]', dir: 1 },
  Neutral: { color: '#c3c2b7', text: 'text-ink-2', dir: 0 },
  Mixed: { color: '#fab219', text: 'text-warn', dir: 0 },
  'Leaning Bearish': { color: '#ff8585', text: 'text-[#ff8585]', dir: -1 },
  Bearish: { color: '#d03b3b', text: 'text-down', dir: -1 },
}

/** Earnings answers: the tone (and, for "one-off or real?", the verdict). */
const TONE: Record<EarningsAnswer['tone'], { color: string; text: string; label: string }> = {
  bullish: { color: '#22c55e', text: 'text-up', label: 'Bullish Print' },
  bearish: { color: '#d03b3b', text: 'text-down', label: 'Bearish Print' },
  mixed: { color: '#fab219', text: 'text-warn', label: 'Mixed Print' },
}
const VERDICT: Record<NonNullable<EarningsAnswer['verdict']>, { color: string; label: string }> = {
  'One-Off': { color: '#fab219', label: 'Mostly One-Off' },
  Underlying: { color: '#7cc0ff', label: 'Underlying' },
  Mixed: { color: '#c3c2b7', label: 'Part One-Off' },
  Unclear: { color: '#898781', label: 'Cause Unclear' },
}

/** The short badge for any answer: a Core Assessment's stance, or an
 *  earnings answer's verdict / tone. */
export function answerBadge(a: AskResult['answer']): { text: string; color: string; cls: string } | null {
  if (!a) return null
  if (isEarningsAnswer(a)) {
    if (a.verdict) return { text: VERDICT[a.verdict].label, color: VERDICT[a.verdict].color, cls: '' }
    if (a.mode === 'upcoming') return { text: 'Earnings Preview', color: '#a78bfa', cls: 'text-[#a78bfa]' }
    const t = TONE[a.tone]
    return { text: t.label, color: t.color, cls: t.text }
  }
  const st = STANCE[a.stance]
  return { text: a.stance, color: st.color, cls: st.text }
}

const STEPS: { key: AskResult['status']; text: string }[] = [
  { key: 'gathering', text: 'Gathering market data' },
  { key: 'thinking', text: 'Claude is thinking' },
  { key: 'checking', text: 'Checking every number' },
]

const reduceMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const fmtWhen = (iso: string) => {
  const d = new Date(iso)
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** What the ring + lens bars draw: the app's rule-based score, with Claude's
 *  one-line reasons merged in when the view is an answer. */
interface ViewLens {
  key: AskLens['key']
  title: string
  score: number | null
  label: AskLens['label']
  reason?: string
  inputs: CoreScoreInput[]
  evidence?: AskEvidence[]
  thin?: boolean
}
interface View {
  score: number | null
  stance: AskAnswer['stance']
  lenses: ViewLens[]
  ruleBased: boolean
}

function fromScore(sc: CoreScore, reasons?: AskLens[]): View {
  return {
    score: sc.score,
    stance: sc.stance,
    ruleBased: true,
    lenses: sc.lenses.map((l) => {
      const ai = reasons?.find((r) => r.key === l.key)
      return { ...l, reason: ai?.reason, evidence: ai?.evidence }
    }),
  }
}

/** Answers from before the rule-based score: Claude's own lens scores. */
function fromLegacy(a: AskAnswer): View {
  const scored = a.lenses.filter((l) => l.label !== 'No Data')
  return {
    score: scored.length ? Math.round(scored.reduce((s, l) => s + l.score, 0) / scored.length) : null,
    stance: a.stance,
    ruleBased: false,
    lenses: a.lenses.map((l) => ({ ...l, title: LENS_META[l.key].title, inputs: [] })),
  }
}

/** A lens agrees with the stance when its score leans the same way. */
function aligned(v: View): number {
  const dir = STANCE[v.stance].dir
  return v.lenses.filter(
    (l) => l.score != null && (dir === 0 ? Math.abs(l.score - 50) < 15 : (l.score - 50) * dir >= 10),
  ).length
}

/** Text with `[fact_id]` citations turned into small numbered chips: each is
 *  the app fact behind the claim. Hover (desktop) or tap (phone) shows it. */
function Cited({ text, facts }: { text: string; facts: Map<string, { label: string; value: string }> }) {
  const [open, setOpen] = useState<string | null>(null)
  // "claim [a][b]." -> chips hug the claim; no stray space before the period
  const parts = text.replace(/\s+(\[[A-Za-z0-9_]+\])/g, '$1').split(/(\[[A-Za-z0-9_]+\])/g)
  let n = 0
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[([A-Za-z0-9_]+)\]$/)
        if (!m) return <span key={i}>{p}</span>
        const f = facts.get(m[1])
        if (!f) return null // an unknown id: drop the marker (the backend never backs it)
        n += 1
        return (
          <span key={i}>
            <button
              type="button"
              title={`${f.label}: ${f.value}`}
              onClick={() => setOpen((o) => (o === m[1] ? null : m[1]))}
              className={`mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 align-[1px] text-[9.5px] font-semibold tabular-nums transition ${
                open === m[1] ? 'bg-[#2a62b8] text-white' : 'bg-edge text-ink-2 hover:bg-ink-muted hover:text-page'
              }`}
            >
              {n}
            </button>
            {open === m[1] && (
              <span className="mx-0.5 rounded bg-page px-1.5 py-0.5 text-[11px] text-ink-muted">
                {f.label}: <span className="text-ink-2">{f.value}</span>
              </span>
            )}
          </span>
        )
      })}
    </>
  )
}

function Ring({ v, animate }: { v: View; animate: boolean }) {
  const scored = v.lenses.filter((l) => l.score != null)
  const avg = v.score ?? 50
  const st = STANCE[v.stance]
  const R = 46
  const C = 2 * Math.PI * R
  const [shown, setShown] = useState(animate ? 0 : avg)
  useEffect(() => {
    if (!animate) return setShown(avg)
    const t = requestAnimationFrame(() => setShown(avg))
    return () => cancelAnimationFrame(t)
  }, [avg, animate])
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative h-[92px] w-[92px] @lg/ask:h-[120px] @lg/ask:w-[120px]">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle cx="60" cy="60" r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="9" />
          <circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke={st.color}
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - shown / 100)}
            style={{
              transition: animate ? 'stroke-dashoffset 1.1s cubic-bezier(0.2,0.7,0.2,1)' : undefined,
              filter: `drop-shadow(0 0 6px ${st.color}55)`,
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
          <span className={`text-[12.5px] font-bold leading-tight @lg/ask:text-[15px] ${st.text}`}>{v.stance}</span>
          <span className="mt-0.5 text-[10px] tabular-nums text-ink-muted">
            {v.score == null ? 'no data' : `score ${Math.round(avg)}`}
          </span>
        </div>
      </div>
      <p className="text-center text-[10.5px] text-ink-muted @lg/ask:text-[11px]">
        {aligned(v)} of {scored.length || 3} lenses aligned
      </p>
    </div>
  )
}

function LensBar({ l, i, animate }: { l: ViewLens; i: number; animate: boolean }) {
  const m = LENS_META[l.key]
  const [open, setOpen] = useState(false)
  const none = l.score == null
  const hasDetail = l.inputs.length > 0 || !!l.evidence?.length
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group w-full text-left"
        aria-expanded={open}
        disabled={!hasDetail}
        title={hasDetail ? 'How this score was built' : undefined}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold text-ink">
            {m.title}
            {l.score != null && <span className="ml-1.5 text-[11px] font-normal tabular-nums text-ink-muted">{l.score}</span>}
            {hasDetail && (
              <ExpandIcon open={open} size="sm" className="ml-1.5 align-middle" />
            )}
          </span>
          <span className={`text-[11.5px] font-semibold ${LABEL_TONE[l.label]}`}>{l.label}</span>
        </div>
        <div className="mt-1.5 h-[7px] overflow-hidden rounded-full bg-white/[0.06]">
          {!none && (
            <span
              className={`block h-full rounded-full ${animate ? 'sa-bar' : ''}`}
              style={{
                width: `${Math.max(4, l.score ?? 0)}%`,
                background: `linear-gradient(90deg, ${m.grad[1]}, ${m.grad[0]})`,
                boxShadow: `0 0 8px ${m.grad[0]}44`,
                animationDelay: animate ? `${0.15 + i * 0.12}s` : undefined,
              }}
            />
          )}
        </div>
      </button>
      {l.reason && <p className="mt-1 text-[11.5px] leading-snug text-ink-muted">{l.reason}</p>}
      {open && l.inputs.length > 0 && (
        <div className="mt-1.5 rounded-md bg-page/60 px-2.5 py-2 text-[11px]">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">How This Score Was Built</p>
          <ul className="space-y-1">
            <li className="flex justify-between gap-2 text-ink-muted">
              <span>Neutral start</span>
              <span className="tabular-nums">50</span>
            </li>
            {l.inputs.map((x) => (
              <li key={x.key} className="flex min-w-0 items-baseline gap-2" title={`Rule: ${x.rule}`}>
                <span className="min-w-0 flex-1">
                  <span className="text-ink-2">{x.label}</span>
                  <span className="text-ink-muted"> · {x.value}</span>
                </span>
                <span
                  className={`shrink-0 tabular-nums font-semibold ${
                    x.points > 0.05 ? 'text-up' : x.points < -0.05 ? 'text-down' : 'text-ink-muted'
                  }`}
                >
                  {x.points > 0 ? '+' : x.points < 0 ? '−' : '±'}
                  {Math.abs(x.points).toFixed(1)}
                </span>
              </li>
            ))}
            <li className="flex justify-between gap-2 border-t border-hairline pt-1 font-semibold text-ink-2">
              <span>Score</span>
              <span className="tabular-nums">{l.score}</span>
            </li>
          </ul>
          {l.thin && (
            <p className="mt-1 text-[10.5px] text-ink-muted">
              Fewer than 3 inputs, so it's pulled toward neutral. One stat can't decide a lens.
            </p>
          )}
        </div>
      )}
      {open && l.inputs.length === 0 && !!l.evidence?.length && (
        <ul className="mt-1.5 space-y-0.5 rounded-md bg-page/60 px-2.5 py-1.5 text-[11px]">
          {l.evidence.map((e) => (
            <li key={e.id} className="flex min-w-0 gap-2">
              <span className="shrink-0 text-ink-muted">{e.label}</span>
              <span className="min-w-0 truncate text-ink-2" title={e.value}>
                {e.value}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Ring + lens bars, shared by the live score and an answer. */
function ScoreBody({ v, animate }: { v: View; animate: boolean }) {
  // phone: the ring beside the lens bars, not stacked above them
  return (
    <div className="mt-3 grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 @lg/ask:grid-cols-[140px_minmax(0,1fr)] @lg/ask:gap-5">
      <Ring v={v} animate={animate} />
      <div className="space-y-3">
        {v.lenses.map((l, i) => (
          <LensBar key={l.key} l={l} i={i} animate={animate} />
        ))}
      </div>
    </div>
  )
}

const SCORE_NOTE =
  "Rule-based: every lens is scored by fixed rules from the app's own data, so the same data always gives the same score. Tap a lens to see each input's points. It describes the stock; it isn't tested to predict returns. The Signal Summary is the measured signal."

/** The live score, shown before any question: no AI, no usage. */
export function LiveScoreCard({ sc, animate }: { sc: CoreScore; animate: boolean }) {
  const motion = animate && !reduceMotion()
  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-hairline bg-surface p-4 md:p-5 ${motion ? 'ui-rise' : ''}`}
      style={{ backgroundImage: 'radial-gradient(120% 60% at 50% -10%, rgba(124,192,255,0.08), transparent 60%)' }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-[17px] font-bold text-brand">Core Assessment</h4>
        <span className="flex items-center gap-1 text-[10.5px] text-ink-muted">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-up" />
          Rule-Based · Live
          <InfoTip align="end" content={SCORE_NOTE} />
        </span>
      </div>
      <ScoreBody v={fromScore(sc)} animate={motion} />
      {sc.watch.length > 0 && (
        <ul className="mt-3 space-y-1 text-[11.5px] text-warn">
          {sc.watch.map((w) => (
            <li key={w}>⚑ {w}</li>
          ))}
        </ul>
      )}
      <p className="mt-4 border-t border-hairline pt-2.5 text-[10.5px] text-ink-muted">
        Last Update {fmtWhen(sc.as_of)}
      </p>
    </div>
  )
}

export function AssessmentCard({
  r,
  animate = true,
  onLive,
}: {
  r: AskResult
  animate?: boolean
  onLive?: () => void
}) {
  const a = r.answer
  if (!a) return null
  if (isEarningsAnswer(a)) return <EarningsCard r={r} a={a} animate={animate} onLive={onLive} />
  const motion = animate && !reduceMotion()
  const view = a.score ? fromScore(a.score, a.lenses) : fromLegacy(a)
  const facts = new Map<string, { label: string; value: string }>()
  a.lenses.forEach((l) => l.evidence?.forEach((e) => facts.set(e.id, e)))
  a.tiles.forEach((t) => facts.set(t.fact, t))
  Object.entries(a.cited ?? {}).forEach(([id, f]) => facts.set(id, f))
  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-hairline bg-surface p-4 md:p-5 ${motion ? 'ui-rise' : ''}`}
      style={{ backgroundImage: 'radial-gradient(120% 60% at 50% -10%, rgba(124,192,255,0.08), transparent 60%)' }}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 border-l-2 border-[#7cc0ff] pl-2.5 text-[13.5px] font-medium text-ink">{r.question}</p>
        {onLive && (
          <button
            type="button"
            onClick={onLive}
            className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-[10.5px] text-ink-muted hover:border-ink-muted hover:text-ink"
          >
            Live Score
          </button>
        )}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <h4 className="text-[17px] font-bold text-brand">Core Assessment</h4>
        <span className="text-[10.5px] text-ink-muted">
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#7cc0ff] align-middle" />
          {view.ruleBased ? 'Rule-Based Score + AI Explanation' : 'AI Synthesis'} · {a.confidence} confidence
        </span>
      </div>

      <ScoreBody v={view} animate={motion} />

      {a.answer && <p className="mt-4 text-[13.5px] read-body">{a.answer}</p>}

      {a.tiles.length > 0 && (
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-hairline pt-3">
          {a.tiles.map((t, i) => (
            <div key={t.fact} className={`min-w-0 ${motion ? 'sa-rise' : ''}`} style={{ animationDelay: motion ? `${0.4 + i * 0.08}s` : undefined }}>
              <p className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-ink-muted" title={t.label}>
                {t.label}
              </p>
              <p className="mt-0.5 break-words text-[15px] font-bold leading-tight tabular-nums text-brand sm:text-[17px]">
                {t.value}
              </p>
              {t.caption && t.caption.toLowerCase() !== t.label.toLowerCase() && (
                <p className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">{t.caption}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {(a.points.length > 0 || a.risks.length > 0) && (
        <div className="mt-4 grid gap-4 @2xl/ask:grid-cols-2">
          {a.points.length > 0 && (
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Key Points</p>
              <ul className="mt-1.5 space-y-1.5 text-[12.5px] leading-snug text-ink-2">
                {a.points.map((p, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#7cc0ff]" />
                    <span>
                      <Cited text={p} facts={facts} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.risks.length > 0 && (
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">Risks</p>
              <ul className="mt-1.5 space-y-1.5 text-[12.5px] leading-snug text-ink-2">
                {a.risks.map((p, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-down" />
                    <span>
                      <Cited text={p} facts={facts} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <p className="mt-3 text-[10.5px] text-ink-muted">
        <span className="mr-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-edge px-1 text-[9px] font-semibold text-ink-2">1</span>
        Numbered dots are the app data behind each claim. Tap one to see it.
      </p>
      <p className="mt-3 border-t border-hairline pt-2.5 text-[10.5px] leading-relaxed text-ink-muted">
        {view.ruleBased ? "Score from the app's rules at the time; explanation" : 'AI opinion'} via your Claude
        subscription · {fmtWhen(r.created_at)}
        {r.duration_s != null && ` · ${Math.round(r.duration_s)}s`} · every number checked against the app's data
        {r.removed > 0 && ` (${r.removed} unverified statement${r.removed > 1 ? 's' : ''} removed)`}. The Signal Summary
        verdict, not this, is the measured signal.
      </p>
      <ContinueInClaude r={r} />
    </div>
  )
}

const TOPIC_DOT: Record<string, string> = {
  Results: '#7cc0ff',
  Quality: '#fab219',
  Guidance: '#5fe08f',
  Reaction: '#c3c2b7',
  'Track Record': '#a78bfa',
  Setup: '#22b8cf',
  Watch: '#ec6fae',
  Risks: '#d03b3b',
}

/** An earnings question's card: headline, verdict, the direct answer, three
 *  numbers and topic sections (Results / Quality / Reaction / Watch...). */
function EarningsCard({ r, a, animate, onLive }: { r: AskResult; a: EarningsAnswer; animate: boolean; onLive?: () => void }) {
  const motion = animate && !reduceMotion()
  const facts = new Map<string, { label: string; value: string }>()
  a.tiles.forEach((t) => facts.set(t.fact, t))
  Object.entries(a.cited ?? {}).forEach(([id, f]) => facts.set(id, f))
  const badge = answerBadge(a)!
  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-hairline bg-surface p-4 md:p-5 ${motion ? 'ui-rise' : ''}`}
      style={{ backgroundImage: `radial-gradient(120% 60% at 50% -10%, ${badge.color}14, transparent 60%)` }}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 border-l-2 border-[#7cc0ff] pl-2.5 text-[13.5px] font-medium text-ink">{r.question}</p>
        {onLive && (
          <button
            type="button"
            onClick={onLive}
            className="shrink-0 rounded-full border border-edge px-2 py-0.5 text-[10.5px] text-ink-muted hover:border-ink-muted hover:text-ink"
          >
            Live Score
          </button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[17px] font-bold text-brand">{a.mode === 'upcoming' ? 'Earnings Preview' : 'Earnings Review'}</h4>
        <span className="flex items-center gap-2 text-[10.5px] text-ink-muted">
          <span
            className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
            style={{ color: badge.color, borderColor: `${badge.color}55`, background: `${badge.color}14` }}
          >
            {badge.text}
          </span>
          {a.confidence} confidence
        </span>
      </div>
      {a.headline && <p className="mt-2 text-[14.5px] font-semibold leading-snug text-ink">{a.headline}</p>}
      {a.answer && (
        <p className="mt-2 text-[13.5px] read-body">
          <Cited text={a.answer} facts={facts} />
        </p>
      )}

      {a.tiles.length > 0 && (
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-hairline pt-3">
          {a.tiles.map((t, i) => (
            <div key={t.fact} className={`min-w-0 ${motion ? 'sa-rise' : ''}`} style={{ animationDelay: motion ? `${0.2 + i * 0.08}s` : undefined }}>
              <p className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-ink-muted" title={t.label}>
                {t.label}
              </p>
              <p className="mt-0.5 break-words text-[15px] font-bold leading-tight tabular-nums text-brand sm:text-[17px]">{t.value}</p>
              {t.caption && t.caption.toLowerCase() !== t.label.toLowerCase() && (
                <p className="mt-0.5 text-[10.5px] leading-snug text-ink-muted">{t.caption}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {a.sections.length > 0 && (
        <div className="mt-4 grid gap-2.5 @2xl/ask:grid-cols-2">
          {a.sections.map((x, i) => (
            <div
              key={i}
              className={`min-w-0 rounded-lg border border-hairline bg-page/40 px-3 py-2 ${motion ? 'sa-rise' : ''}`}
              style={{ animationDelay: motion ? `${0.35 + i * 0.06}s` : undefined }}
            >
              <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: TOPIC_DOT[x.topic] ?? '#7cc0ff' }} />
                {x.topic}
              </p>
              <p className="mt-1 text-[12.5px] leading-snug text-ink-2">
                <Cited text={x.text} facts={facts} />
              </p>
            </div>
          ))}
        </div>
      )}

      <p className="mt-3 text-[10.5px] text-ink-muted">
        <span className="mr-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-edge px-1 text-[9px] font-semibold text-ink-2">1</span>
        Numbered dots are the app data behind each claim (statements, consensus, reactions, headlines). Tap one to see it.
      </p>
      <p className="mt-3 border-t border-hairline pt-2.5 text-[10.5px] leading-relaxed text-ink-muted">
        AI reading of moomoo's earnings numbers and income statement via your Claude subscription · {fmtWhen(r.created_at)}
        {r.duration_s != null && ` · ${Math.round(r.duration_s)}s`} · every number checked against the app's data
        {r.removed > 0 && ` (${r.removed} unverified statement${r.removed > 1 ? 's' : ''} removed)`}. Guidance and management
        commentary only appear when a headline carries them.
      </p>
      <ContinueInClaude r={r} />
    </div>
  )
}

/** "Continue in Claude": the saved session can be resumed in Claude Code
 *  (follow-up questions there use the normal Claude Code, with its tools). */
function ContinueInClaude({ r }: { r: AskResult }) {
  const [copied, setCopied] = useState(false)
  if (!r.session_id || !r.session_dir) return null
  const cmd = `cd "${r.session_dir}"; claude --resume ${r.session_id}`
  return (
    <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md bg-page/60 px-2.5 py-1.5 text-[10.5px]">
      <span className="shrink-0 text-ink-muted">Continue in Claude</span>
      <code className="min-w-0 flex-1 truncate text-ink-2" title={`${r.session_title}
${cmd}`}>
        {cmd}
      </code>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard?.writeText(cmd).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          })
        }
        className="shrink-0 rounded border border-edge px-1.5 py-0.5 text-ink-2 hover:border-ink-muted hover:text-ink"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

export function Progress({ status }: { status: AskResult['status'] }) {
  const at = STEPS.findIndex((s) => s.key === status)
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <ul className="space-y-2 text-[12.5px]">
        {STEPS.map((s, i) => (
          <li key={s.key} className={`flex items-center gap-2.5 ${i > at ? 'text-ink-muted/60' : i === at ? 'text-ink' : 'text-ink-muted'}`}>
            <span className="relative flex h-2 w-2">
              {i === at && <span className="absolute inline-flex h-full w-full rounded-full bg-[#7cc0ff] opacity-60 motion-safe:animate-ping" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${i < at ? 'bg-up' : i === at ? 'bg-[#7cc0ff]' : 'bg-edge'}`} />
            </span>
            {s.text}
            {i < at && <span className="text-up">✓</span>}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-ink-muted">Usually 10–60 seconds.</p>
    </div>
  )
}

/** The Ask state for one ticker, shared by the question box and the answers
 *  (the stock page shows the box in the Profile panel when there is room and
 *  the answers under Insight & News). */
export function useAsk(code: string) {
  const [status, setStatus] = useState<AskStatus | null>(null)
  const [q, setQ] = useState('')
  const [current, setCurrent] = useState<AskResult | null>(null)
  const [history, setHistory] = useState<AskResult[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [fresh, setFresh] = useState(false) // animate only an answer that just arrived
  const [live, setLive] = useState<CoreScore | null>(null)
  const poll = useRef<number | null>(null)

  const loadHistory = useCallback(() => {
    getAskHistory(code)
      .then((h) => {
        setHistory(h)
      })
      .catch(() => {})
  }, [code])

  useEffect(() => {
    setCurrent(null)
    setHistory([])
    setErr(null)
    setLive(null)
    getAskStatus().then(setStatus).catch(() => setStatus(null))
    getCoreScore(code).then(setLive).catch(() => setLive(null))
    loadHistory()
    return () => {
      if (poll.current) window.clearTimeout(poll.current)
    }
  }, [code, loadHistory])

  const follow = useCallback(
    (id: number) => {
      getAsk(id)
        .then((r) => {
          setCurrent(r)
          if (r.status === 'done' || r.status === 'error') {
            setFresh(true)
            loadHistory()
            getAskStatus().then(setStatus).catch(() => {})
          } else {
            poll.current = window.setTimeout(() => follow(id), 1500)
          }
        })
        .catch(() => {
          poll.current = window.setTimeout(() => follow(id), 3000)
        })
    },
    [loadHistory],
  )

  const running = !!current && current.status !== 'done' && current.status !== 'error'

  const submit = (text: string) => {
    const question = text.trim()
    if (!question || running) return
    setErr(null)
    askQuestion(code, question)
      .then(({ id }) => {
        setQ('')
        setFresh(false)
        setCurrent({ id, code, question, status: 'gathering', created_at: new Date().toISOString(), finished_at: null, duration_s: null, model: null, answer: null, removed: 0, error: null })
        follow(id)
      })
      .catch((e: Error) => setErr(e.message.replace(/^\d+:\s*/, '')))
  }

  const left = status ? Math.max(0, status.cap - status.used_today) : null
  // Quick questions already asked (or being answered) for this ticker today are
  // switched off until tomorrow; a failed one stays available to retry.
  const today = localDay(new Date())
  const askedToday = new Set(
    [...history, ...(current ? [current] : [])]
      .filter((h) => h.status !== 'error' && localDay(new Date(h.created_at)) === today)
      .map((h) => h.question),
  )
  const disabled = !status?.ready || running || left === 0

  return { code, status, q, setQ, current, setCurrent, history, err, fresh, setFresh, live, running, submit, left, askedToday, disabled, loadHistory }
}
export type AskState = ReturnType<typeof useAsk>

/** The earnings questions that fit this stock right now (it just reported,
 *  or reports soon) - from the saved earnings record, no moomoo call. */
export function useEarningsQuestions(code: string | null) {
  const [q, setQ] = useState<AskQuestions | null>(null)
  useEffect(() => {
    setQ(null)
    if (!code) return
    let alive = true
    getAskQuestions(code)
      .then((r) => alive && setQ(r))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [code])
  return q
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** "Reported 2 days ago" / "Reports in 12 days" + its question chips. */
export function EarningsChips({
  q,
  askedToday,
  disabled,
  onAsk,
  wrap = false,
}: {
  q: AskQuestions | null
  askedToday: Set<string>
  disabled: boolean
  onAsk: (question: string) => void
  wrap?: boolean
}) {
  if (!q?.phase || q.questions.length === 0) return null
  const when =
    q.phase === 'reported'
      ? q.days_since === 0
        ? 'Reported today'
        : `Reported ${plural(q.days_since ?? 0, 'day')} ago`
      : q.days_until === 0
        ? 'Reports today'
        : `Reports in ${plural(q.days_until ?? 0, 'day')}`
  return (
    <div className={`flex items-center gap-1.5 ${wrap ? 'flex-wrap' : '-mx-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]'}`}>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#a78bfa]/15 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-[#c4b5fd]">
        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M8 3v4M16 3v4M4 10h16" strokeLinecap="round" />
        </svg>
        {when}
      </span>
      {q.questions.map((s) => {
        const done = askedToday.has(s)
        return (
          <button
            key={s}
            type="button"
            disabled={disabled || done}
            onClick={() => onAsk(s)}
            title={done ? 'Already asked today for this ticker. It can be asked again tomorrow.' : undefined}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11.5px] transition disabled:cursor-not-allowed ${wrap ? '' : 'whitespace-nowrap'} ${
              done
                ? 'border-hairline text-ink-muted/70'
                : 'border-[#a78bfa]/45 bg-[#a78bfa]/10 text-ink hover:bg-[#a78bfa]/20 disabled:opacity-40'
            }`}
          >
            {done && <span className="mr-1 text-up">✓</span>}
            {s}
          </button>
        )
      })}
    </div>
  )
}

/** The question box: input, quick questions and the plan status line.
 *  `onAsked` runs after a question is sent (the stock page scrolls to the answer). */
export function AskBox({ ask, symbol, onAsked, flat = false }: { ask: AskState; symbol: string; onAsked?: () => void; flat?: boolean }) {
  const { q, setQ, status, left, askedToday, disabled, running, err } = ask
  const earnings = useEarningsQuestions(ask.code)
  const submit = (text: string) => {
    if (!text.trim() || running) return
    ask.submit(text)
    onAsked?.()
  }
  return (
      <div className={flat ? '' : 'rounded-xl border border-hairline bg-surface p-3 md:p-4'}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            submit(q)
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            placeholder={`Ask anything about ${symbol}, earnings too…`}
            className="min-w-0 flex-1 rounded-lg border border-edge bg-page px-3 py-2 text-[14px] text-ink placeholder:text-ink-muted focus:border-ink-muted focus:outline-none"
            aria-label={`Ask a question about ${symbol}`}
          />
          <button
            type="submit"
            disabled={disabled || !q.trim()}
            className="shrink-0 rounded-lg bg-[#2a62b8] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#3a74cc] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {running ? 'Asking…' : 'Ask'}
          </button>
        </form>
        {earnings?.phase && (
          <div className="mt-2">
            <EarningsChips q={earnings} askedToday={askedToday} disabled={disabled} onAsk={submit} />
          </div>
        )}
        <div className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
          {SUGGESTIONS.map((s) => {
            const done = askedToday.has(s)
            return (
              <button
                key={s}
                type="button"
                disabled={disabled || done}
                onClick={() => submit(s)}
                title={done ? 'Already asked today. The answer is in Earlier Questions; it can be asked again tomorrow.' : undefined}
                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] transition disabled:cursor-not-allowed ${
                  done
                    ? 'border-hairline text-ink-muted/70'
                    : 'border-edge text-ink-2 hover:border-ink-muted hover:text-ink disabled:opacity-40'
                }`}
              >
                {done && <span className="mr-1 text-up">✓</span>}
                {s}
              </button>
            )
          })}
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-ink-muted">
          {status == null ? (
            'Checking Claude…'
          ) : status.ready ? (
            <>
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-up" />
              {left} of {status.cap} left today
            </>
          ) : (
            <>
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-warn" />
              {status.reason}
            </>
          )}
          <InfoTip align="end" content="Answered by Claude through your own Claude subscription on this PC (no API key, nothing billed). It gets no tools and only this ticker's public market data: never your positions, orders, account, mail or notes. Every number on the card is checked against the app's data." />
        </p>
        {err && <p className="mt-2 text-[12px] text-down">{err}</p>}
      </div>
  )
}

/** The answers: progress, the assessment card (or the live score) and
 *  Earlier Questions. */
export function AskResults({ ask }: { ask: AskState }) {
  const { current, running, fresh, setFresh, setCurrent, live, history, loadHistory } = ask
  return (
    <div className="space-y-3">
      {current && running && <Progress status={current.status} />}
      {current?.status === 'error' && (
        <div className="rounded-xl border border-hairline bg-surface p-4 text-[12.5px] text-down">
          Couldn't answer “{current.question}”: {current.error}
        </div>
      )}
      {current?.status === 'done' ? (
        <AssessmentCard key={current.id} r={current} animate={fresh} onLive={() => setCurrent(null)} />
      ) : (
        !running && live && <LiveScoreCard sc={live} animate />
      )}

      {history.filter((h) => h.status === 'done' && h.id !== current?.id).length > 0 && (
        <details className="rounded-xl border border-hairline bg-surface px-4 py-2.5 text-[12.5px]">
          <summary className="cursor-pointer select-none text-ink-muted">Earlier Questions</summary>
          <ul className="mt-2 divide-y divide-hairline">
            {history
              .filter((h) => h.status === 'done' && h.id !== current?.id)
              .map((h) => (
                <li key={h.id} className="flex items-center gap-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFresh(true)
                      setCurrent(h)
                    }}
                    className="min-w-0 flex-1 truncate text-left text-ink-2 hover:text-ink"
                  >
                    {h.question}
                  </button>
                  {(() => {
                    const b = answerBadge(h.answer)
                    return b && <span className={`shrink-0 text-[11px] ${b.cls}`} style={b.cls ? undefined : { color: b.color }}>{b.text}</span>
                  })()}
                  <span className="shrink-0 text-[10.5px] text-ink-muted">{fmtWhen(h.created_at)}</span>
                  <button
                    type="button"
                    aria-label="Delete"
                    onClick={() => deleteAsk(h.id).then(loadHistory).catch(() => {})}
                    className="shrink-0 px-1 text-ink-muted hover:text-down"
                  >
                    ×
                  </button>
                </li>
              ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** The Ask panel. `ask` comes from useAsk() in the page, which also feeds the
 *  box in the Profile card; `boxElsewhere` = that box is showing, so only the
 *  answers render here. */
export function AskPanel({ symbol, ask, boxElsewhere = false }: { symbol: string; ask: AskState; boxElsewhere?: boolean }) {
  return (
    <div className="@container/ask space-y-3">
      {!boxElsewhere && <AskBox ask={ask} symbol={symbol} />}
      {boxElsewhere && !ask.current && !ask.live && (
        <p className="rounded-xl border border-dashed border-hairline px-4 py-3 text-[12px] text-ink-muted">Ask a question in the Profile panel at the top; the answer appears here.</p>
      )}
      <AskResults ask={ask} />
    </div>
  )
}
