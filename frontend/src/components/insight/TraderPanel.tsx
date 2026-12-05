import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { createAlert, getAlerts, getTraderBoard, getTraderTradeChart } from '../../api/client'
import { mentorStop, useMyHoldings, WATCH, type MyHolding } from '../../lib/mentorFollow'
import { useConfirm } from '../ui/ConfirmDialog'
import { usePolling } from '../../hooks/usePolling'
import { useLocalState } from '../../hooks/usePersistentState'
import { displayCode } from '../../lib/format'
import type { Account, Alert, TraderBar, TraderBoard, TraderRuleStat, TraderTrade } from '../../types'
import { CandleLayer } from '../charts/Charts'
import { BlurredPicks } from './BlurredPicks'
import { StoryLog } from './StoryLog'
import { MentorJournal } from './MentorJournal'
import { ErrorNote } from '../ui/ErrorNote'
import { FilterPills } from '../ui/FilterPills'
import { Pager, usePager } from '../ui/Pager'
import { SkeletonBar } from '../ui/Skeleton'
import { TickerLink } from '../ui/TickerLink'
import { InfoTip } from '../ui/Tooltip'
import { GoLink } from '../ui/GoLink'

/* A followed trader's real trades (Mentor Academy's Instagram stories). He posts
 * his moomoo holdings and blurs a new name until it moves ±5% from cost; the owner
 * supplies the screenshots and the assistant logs each position. The backend
 * measures every entry against his rules from cached daily bars, so the
 * playbook's hit rates and the win rate below are counted, not recalled. */

const TRADER = 'mentor'

const UP = '#0ca30c'
const DOWN = '#d03b3b'
const INK_MUTED = '#898781'
const SURFACE = '#1a1a19'
const HAIRLINE = '#2c2c2a'
const EMA = {
  e20: { label: 'EMA20', color: '#7f9db9', width: 1.2 },
  e30: { label: 'EMA30', color: '#3987e5', width: 2.2 },
  e50: { label: 'EMA50', color: '#c98a2b', width: 1.2 },
  e150: { label: 'EMA150', color: '#c264d4', width: 1.2 },
} as const

const STATUS: Record<TraderTrade['status'], { label: string; cls: string }> = {
  win: { label: 'Win', cls: 'border-up/50 bg-up/10 text-up' },
  loss: { label: 'Loss', cls: 'border-down/50 bg-down/10 text-down' },
  open: { label: 'Exit Not Shown', cls: 'border-edge text-ink-2' },
  closed: { label: 'Exit Not Shown', cls: 'border-edge text-ink-2' },
}
const EXIT: Record<string, string> = {
  stop: 'Stop hit',
  trail: 'Trailing stop',
  target: 'Took profit',
  lock: 'Locked +5%',
  gone: 'Left Holdings (Est.)',
  unknown: 'Not shown',
}

const money = (v: number) => `$${v.toLocaleString(undefined, { maximumFractionDigits: v < 10 ? 2 : 2 })}`
const pct = (v: number | null | undefined, dp = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(dp)}%`)
const nice = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })

function Card({ title, tip, children, className = '' }: { title: string; tip?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-hairline bg-surface p-4 ${className}`}>
      <h3 className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        {title}
        {tip && <InfoTip content={tip} />}
      </h3>
      {children}
    </section>
  )
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'up' | 'down' }) {
  return (
    <div className="rounded-lg border border-hairline bg-page/40 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold tabular-nums ${tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : 'text-ink'}`}>
        {value}
      </p>
      {sub && <p className="text-[11px] text-ink-muted">{sub}</p>}
    </div>
  )
}

/* ---- the playbook ------------------------------------------------------- */

function Playbook({ b }: { b: TraderBoard }) {
  const r = Object.fromEntries(b.summary.rules.map((x) => [x.key, x]))
  const hit = (k: string) => (r[k] ? `${r[k].hits}/${r[k].of}` : '')
  const wr = (k: string) =>
    r[k]?.met_win_rate != null ? `wins ${r[k].met_win_rate}% when met vs ${r[k].unmet_win_rate ?? '—'}% when not` : ''
  const sections: { title: string; items: { text: React.ReactNode; stat?: string }[] }[] = [
    {
      title: 'Setup Plan',
      items: [
        { text: <>A <b>momentum name in a hot theme</b> — nuclear (OKLO, NNE, BWXT), space (RKLB, SPIR), quantum (IONQ, RGTI, QBTS), AI / chips, fintech.</> },
        { text: <><b>Already in an uptrend</b>: EMA20 above EMA50 above EMA150.</>, stat: hit('trend') },
        { text: <><b>Pulled back</b>, not at the top: 5–50% under the 52-week high.</>, stat: hit('off_high') },
        { text: <>The pullback <b>tests EMA30</b> — every entry but one. It's his line: "守不住ema30防线" is also how he exits (TSLA, 2025-06).</>, stat: hit('ema30_touch') },
      ],
    },
    {
      title: 'Entry Rules',
      items: [
        { text: <>Buys as it <b>turns back up off EMA30</b>, close to EMA20 — never chases a breakout.</>, stat: hit('near_ema20') },
        { text: <>The one rule that moves the odds: the buy day <b>closes above the prior day's high</b> (Turn-Up Day).</>, stat: wr('reclaim') },
        { text: <>Quiet volume and a big prior run are common but <b>don't</b> separate wins from losses.</> },
        { text: <>Often splits the buy across two brokers or adds the next day (OKLO, NNE, IONQ).</> },
      ],
    },
    {
      title: 'Stop Loss',
      items: [
        { text: <>Average loss <b>{pct(b.summary.avg_loss_pct)}</b>, range −2.4% to −8% — set the day he buys.</> },
        { text: <>Placed at a <b>level, not a fixed %</b>: the prior swing low (RACE $474), or just under a round price ($11.50, $40.50, $279.90, $4.49).</> },
        { text: <>A stop hit is a <b>full exit</b>, never averaged down; a gap can blow through it (NNE −8%).</> },
        { text: <>He also sells a lagging name to fund a stronger one (EXEL, "汰弱纳强").</> },
      ],
    },
    {
      title: 'Exit Rules',
      items: [
        { text: <><b>First target sells 50–60%</b> at a round number or prior resistance: STNE $14.50, U $30, OKLO $70, RDDT $200, TSLA $470, BWXT $184.50.</> },
        { text: <>The rest rides a <b>defence line</b> (防线) he raises as it climbs — EMA30 or a round level; up 5%+ the line moves to lock the gain (STX).</> },
        { text: <>Winners run: median win <b>+11%</b>, best +61% (ATOM), +36% (RDDT), +32% (ONDS).</> },
      ],
    },
    {
      title: 'Position Size',
      items: [
        { text: <>Median <b>$63k per new name</b>, most $45–100k, in round share counts (100 / 300 / 1,000 / 2,000 / 5,000).</>, stat: hit('size') },
        { text: <>Adds on strength, never on a loss.</> },
      ],
    },
    {
      title: 'Decode a Blurred Pick',
      items: [
        { text: <>He reveals at <b>±5% from cost either way</b> (PL was revealed on the way down) — so a blurred name is within 5% of his cost.</> },
        { text: <>From the story: <b>shares × cost</b> (≈ $45–100k) and the <b>current price</b>; screen US stocks within ±0.5% of it.</> },
        { text: <>Keep the ones in an uptrend stack, 5–50% under the high, that <b>tested EMA30 in the last 5 days</b> and turned up — then the hot-theme names first.</> },
      ],
    },
  ]
  return (
    <Card
      title="His Playbook"
      tip="Read from his disclosed trades, his own story captions and his public lessons (Learn → Mentor Academy). The x/y after a rule is how many of his logged entries met it, measured from daily bars on the entry day."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((s) => (
          <div key={s.title}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{s.title}</p>
            <ul className="space-y-1.5">
              {s.items.map((it, i) => (
                <li key={i} className="flex gap-2 text-[13px] leading-snug text-ink-2">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-ink-muted" />
                  <span className="min-w-0 flex-1">{it.text}</span>
                  {it.stat && <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">{it.stat}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  )
}

/* ---- entry reasons: how often each rule held ------------------------------ */

function RuleChart({ rules, wins, losses }: { rules: TraderRuleStat[]; wins: number; losses: number }) {
  const data = rules.map((r) => ({
    ...r,
    rate: r.of ? Math.round((r.hits / r.of) * 100) : 0,
  }))
  return (
    <Card
      title="Entry Reasons"
      tip="Bar: the share of his entries that met each rule. Below: the win rate of the trades that met it vs those that didn't (count in brackets). A rule nearly every trade meets is part of his setup but can't tell a winner from a loser; a big gap is the one to watch."
    >
      <div className="h-[300px]">
        <ResponsiveContainer debounce={80}>
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 40, bottom: 0, left: 0 }} barCategoryGap="28%">
            <defs>
              <linearGradient id="mentor-rule" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0%" stopColor="#3987e5" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#3987e5" stopOpacity={0.95} />
              </linearGradient>
            </defs>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis type="category" dataKey="label" width={118} tick={{ fill: INK_MUTED, fontSize: 11 }} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const r = payload[0].payload as (typeof data)[number]
                return (
                  <div style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }} className="max-w-[16rem] rounded-lg px-3 py-2 text-xs">
                    <p className="font-semibold text-ink">{r.label}</p>
                    <p className="text-ink-muted">{r.hint}</p>
                    <p className="mt-1 tabular-nums text-ink-2">
                      {r.hits} of {r.of} entries ({r.rate}%)
                    </p>
                    <p className="tabular-nums">
                      <span className="text-up">Wins {r.win_hits}/{wins}</span>
                      <span className="text-ink-muted"> · </span>
                      <span className="text-down">Losses {r.loss_hits}/{losses}</span>
                    </p>
                  </div>
                )
              }}
            />
            <Bar dataKey="rate" fill="url(#mentor-rule)" radius={[0, 5, 5, 0]} maxBarSize={16} isAnimationActive
              label={{ position: 'right', fill: INK_MUTED, fontSize: 11, formatter: (v: unknown) => `${v}%` }} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Win Rate When Met vs Not</p>
      <div className="space-y-1">
        {data.map((r) => {
          const gap = r.met_win_rate != null && r.unmet_win_rate != null ? r.met_win_rate - r.unmet_win_rate : null
          return (
            <div key={r.key} className="flex items-center gap-2 text-[11px] tabular-nums">
              <span className="w-[118px] shrink-0 truncate text-ink-muted">{r.label}</span>
              <span className="w-16 text-ink-2">{r.met_win_rate != null ? `${r.met_win_rate}%` : '—'} <span className="text-ink-muted">({r.met_n})</span></span>
              <span className="w-16 text-ink-muted">{r.unmet_win_rate != null ? `${r.unmet_win_rate}%` : '—'} ({r.unmet_n})</span>
              {gap != null && gap >= 15 && r.unmet_n >= 5 && (
                <span className="rounded-full border border-up/40 px-1.5 text-up">+{gap} pts</span>
              )}
              {r.unmet_n < 5 && <span className="text-ink-muted">almost always met</span>}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/* ---- one trade on its chart ------------------------------------------------ */

function TradeChart({ t }: { t: TraderTrade }) {
  const ch = usePolling(() => getTraderTradeChart(t.id), 3_600_000, [t.id])
  const rows = useMemo(
    () => (ch.data?.bars ?? []).map((b: TraderBar) => ({ ...b, date: b.d, close: b.c })),
    [ch.data],
  )
  if (ch.error) return <ErrorNote onRetry={ch.refresh}>{ch.error}</ErrorNote>
  if (!ch.data) return <SkeletonBar className="h-72 w-full" />
  if (!rows.length) return <p className="text-xs text-ink-muted">No saved price history for this ticker yet.</p>
  const i = rows.findIndex((r) => r.date === t.entry_date)
  const testFrom = rows[Math.max(0, i - 5)]?.date
  const lo = Math.min(...rows.map((r) => r.l), t.stop_price ?? Infinity)
  const hi = Math.max(...rows.map((r) => r.h))
  const exitColor = t.status === 'loss' ? DOWN : UP
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-muted">
        {Object.values(EMA).map((e) => (
          <span key={e.label} className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: e.color, height: e.width + 0.5 }} />
            {e.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-3 rounded-sm bg-[#3987e5]/20" />
          EMA30 Test Window
        </span>
      </div>
      <div className="h-72">
        <ResponsiveContainer debounce={80}>
          <ComposedChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <XAxis dataKey="date" scale="band" tick={{ fill: INK_MUTED, fontSize: 10 }} tickLine={false} axisLine={{ stroke: HAIRLINE }}
              tickFormatter={(d: string) => nice(d).replace(/, \d\d$/, '')} minTickGap={40} />
            <YAxis domain={[lo * 0.97, hi * 1.02]} tick={{ fill: INK_MUTED, fontSize: 10 }} tickLine={false} axisLine={false} width={44}
              tickFormatter={(v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(2))} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const r = payload[0].payload as (typeof rows)[number]
                return (
                  <div style={{ backgroundColor: SURFACE, border: `1px solid ${HAIRLINE}` }} className="rounded-lg px-3 py-2 text-xs tabular-nums">
                    <p className="font-semibold text-ink">{nice(r.date)}</p>
                    <p className="text-ink-2">O {r.o.toFixed(2)} H {r.h.toFixed(2)} L {r.l.toFixed(2)} C {r.c.toFixed(2)}</p>
                    {Object.entries(EMA).map(([k, e]) => (
                      <p key={k} style={{ color: e.color }}>
                        {e.label} {(r[k as keyof typeof EMA] as number).toFixed(2)}
                      </p>
                    ))}
                  </div>
                )
              }}
            />
            {testFrom && i >= 0 && <ReferenceArea x1={testFrom} x2={t.entry_date} fill="#3987e5" fillOpacity={0.12} />}
            <CandleLayer rows={rows} />
            {/* An invisible close series gives the tooltip its payload on every bar. */}
            <Line dataKey="c" stroke="transparent" dot={false} activeDot={false} isAnimationActive={false} />
            {(Object.keys(EMA) as (keyof typeof EMA)[]).map((k) => (
              <Line key={k} dataKey={k} stroke={EMA[k].color} strokeWidth={EMA[k].width} dot={false} isAnimationActive={false} />
            ))}
            <ReferenceLine y={t.entry_price} stroke="#e5e5e2" strokeDasharray="4 3" strokeOpacity={0.7}
              label={{ value: `Entry ${t.entry_price}`, position: 'insideTopLeft', fill: '#e5e5e2', fontSize: 10 }} />
            {t.stop_price != null && (
              <ReferenceLine y={t.stop_price} stroke={DOWN} strokeDasharray="4 3"
                label={{ value: `Stop ${t.stop_price}`, position: 'insideBottomLeft', fill: DOWN, fontSize: 10 }} />
            )}
            {i >= 0 && <ReferenceDot x={t.entry_date} y={t.entry_price} r={5} fill="#3987e5" stroke="#e5e5e2" strokeWidth={1.5} />}
            {t.exit_date && t.exit_price != null && (
              <ReferenceDot x={t.exit_date} y={t.exit_price} r={5} fill={exitColor} stroke="#e5e5e2" strokeWidth={1.5} />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-[11px] text-ink-muted">
        Blue dot: his buy · {t.exit_date ? (t.status === 'loss' ? 'red' : 'green') + ' dot: his exit · ' : ''}shaded: the 5 days his rule looks at for the EMA30 test.
      </p>
    </div>
  )
}

function RuleDots({ t, defs }: { t: TraderTrade; defs: TraderBoard['rule_defs'] }) {
  if (!t.measured) return <span className="text-[11px] text-ink-muted">no bars</span>
  return (
    <span className="inline-flex items-center gap-[3px]" title={`${t.measured.score} of ${defs.length} rules met`}>
      {defs.map((d) => (
        <span key={d.key} className={`h-2 w-2 rounded-full ${t.measured!.rules[d.key]?.ok ? 'bg-up' : 'bg-edge'}`} />
      ))}
      <span className="ml-1 text-[11px] tabular-nums text-ink-muted">
        {t.measured.score}/{defs.length}
      </span>
    </span>
  )
}

function TradeDetail({ t, defs }: { t: TraderTrade; defs: TraderBoard['rule_defs'] }) {
  return (
    <div className="@container/jt grid gap-4 border-t border-hairline bg-page/30 p-3 @3xl/jt:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <TradeChart t={t} />
      <div className="space-y-3">
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Why This Entry</p>
          <ul className="space-y-1">
            {defs.map((d) => {
              const c = t.measured?.rules[d.key]
              return (
                <li key={d.key} className="flex items-start gap-2 text-[12px]" title={d.hint}>
                  <span className={c?.ok ? 'text-up' : 'text-ink-muted'}>{c?.ok ? '✓' : '✗'}</span>
                  <span className={`w-32 shrink-0 ${c?.ok ? 'text-ink' : 'text-ink-muted'}`}>{d.label}</span>
                  <span className="min-w-0 text-ink-muted tabular-nums">{c?.value ?? '—'}</span>
                </li>
              )
            })}
          </ul>
        </div>
        {t.measured && (
          <p className="text-[12px] tabular-nums text-ink-2">
            Best after entry <span className="text-up">{pct(t.measured.peak_pct)}</span> · worst{' '}
            <span className="text-down">{pct(t.measured.trough_pct)}</span>
            {t.exit_date ? ' (until his exit)' : ' (next 30 trading days)'}
          </p>
        )}
        <TtLine t={t} />
        {(t.reflections ?? []).map((r) => (
          <div key={r.id} className="rounded-md border-l-2 border-brand/60 bg-surface/60 px-3 py-2">
            <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              His Reflection{r.date ? ` · ${nice(r.date)}` : ''}
            </p>
            {r.summary && <p className="text-[12px] text-ink read-body">{r.summary}</p>}
            {r.lesson && <p className="mt-1 text-[12px] text-ink-2 read-body">{r.lesson}</p>}
          </div>
        ))}
        {t.note && (
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">His Stories</p>
            <p className="text-[12px] read-body">{t.note}</p>
          </div>
        )}
        {t.date_estimated && (
          <p className="text-[11px] text-ink-muted">
            Entry date estimated: the last session before the story where the price traded at his cost.
          </p>
        )}
      </div>
    </div>
  )
}

/* ---- following him: your position, his exit, a stop alert -------------------- */

function FollowStrip({ t, held, alerts, onAlert }: { t: TraderTrade; held: MyHolding[]; alerts: Alert[]; onAlert: () => void }) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const w = t.watch_state ? WATCH[t.watch_state] : null
  const stop = mentorStop(t)
  // an existing price-down alert within 1% of his stop counts as set
  const set = alerts.find((a) => a.code === t.code && a.enabled !== false && a.reminder_type === 'PRICE_DOWN' && a.value != null && Math.abs(a.value / stop - 1) <= 0.01)
  const addAlert = async () => {
    const ok = await confirm({
      title: `Alert at Mentor's stop for ${displayCode(t.code)}?`,
      message: `A moomoo price alert when ${displayCode(t.code)} falls to ${money(stop)} (${t.stop_price ? 'his logged stop' : 'about 5% under his cost of ' + money(t.entry_price)}). It fires on your phone even with the PC off.`,
      confirmLabel: 'Set Alert',
      cancelLabel: 'Not Now',
    })
    if (!ok) return
    setBusy(true)
    setErr(null)
    try {
      await createAlert({ code: t.code, reminder_type: 'PRICE_DOWN', freq: 'ONCE', value: stop, note: `Mentor stop · his cost ${t.entry_price}` })
      onAlert()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-hairline px-3 py-2 text-[12px]">
      {w && (
        <span title={t.watch_note ?? undefined} className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${w.cls}`}>
          ⚠ {w.label}
        </span>
      )}
      {t.watch_note && <span className="min-w-0 truncate text-ink-muted">{t.watch_note}</span>}
      {held.map((h) => (
        <span key={h.account} className="rounded-md border border-brand/40 bg-brand/10 px-2 py-0.5 font-medium text-ink"
          title={`Your ${h.account} position`}>
          You hold {h.qty.toLocaleString()} {h.cost != null && <>@ {money(h.cost)}</>}{' '}
          <span className="text-ink-muted">· {h.account === 'real' ? 'Real' : 'Paper'}</span>
          {h.pl != null && <span className={`ml-1 tabular-nums ${h.pl >= 0 ? 'text-up' : 'text-down'}`}>{pct(h.pl)}</span>}
        </span>
      ))}
      {held.length > 0 && (
        set ? (
          <span className="ml-auto text-[11.5px] text-up" title={`moomoo alert at ${money(set.value ?? stop)}`}>🔔 Stop alert on at {money(set.value ?? stop)}</span>
        ) : (
          <button type="button" onClick={addAlert} disabled={busy}
            className="ml-auto rounded-md border border-edge px-2 py-0.5 text-[11.5px] font-semibold text-ink-2 hover:border-ink-muted hover:text-ink disabled:opacity-50">
            🔔 Alert at his stop {money(stop)}
          </button>
        )
      )}
      {err && <span className="w-full text-[11px] text-down">{err}</span>}
    </div>
  )
}

function TradeRow({ t, defs, account, open, onToggle, held = [], alerts = [], onAlert = () => {} }: {
  t: TraderTrade
  defs: TraderBoard['rule_defs']
  account: Account
  open: boolean
  onToggle: () => void
  held?: MyHolding[]
  alerts?: Alert[]
  onAlert?: () => void
}) {
  const st = STATUS[t.status]
  return (
    <div id={`iv-trader:${t.id}`} className="scroll-mt-28 rounded-lg border border-hairline bg-surface">
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-left hover:bg-edge/30 md:grid-cols-[7rem_6.5rem_minmax(0,1fr)_7rem_8.5rem_9rem]">
        <span className="flex items-baseline gap-1.5">
          <span onClick={(e) => e.stopPropagation()}>
            <TickerLink code={t.code} account={account} className="font-semibold">{displayCode(t.code)}</TickerLink>
          </span>
          <span onClick={(e) => e.stopPropagation()}><TtBadge t={t} /></span>
          {(t.reflections?.length ?? 0) > 0 && (
            <span title="He posted about this trade: open it to read his reflection" className="text-[11px] text-brand">💬</span>
          )}
          <span className="truncate text-[11px] text-ink-muted md:hidden">{t.name}</span>
        </span>
        <span className={`justify-self-end rounded-full border px-2 py-0.5 text-[11px] font-semibold md:order-5 md:justify-self-start ${st.cls}`}>
          {st.label}
          {t.result_pct != null && <span className="ml-1 tabular-nums">{pct(t.result_pct)}</span>}
        </span>
        <span className="text-[12px] tabular-nums text-ink-2 md:order-2">{nice(t.entry_date)}</span>
        <span className="col-span-2 text-[12px] tabular-nums text-ink-muted md:order-3 md:col-span-1">
          {t.qty?.toLocaleString()} × {money(t.entry_price)}
          {t.size != null && <span className="ml-1">≈ ${(t.size / 1000).toFixed(0)}k</span>}
          {t.stop_pct != null && <span className="ml-2 text-down">stop {pct(t.stop_pct)}</span>}
        </span>
        <span className="text-[12px] text-ink-muted md:order-4">{t.exit_reason ? EXIT[t.exit_reason] ?? t.exit_reason : 'Still held?'}</span>
        <span className="justify-self-end md:order-6"><RuleDots t={t} defs={defs} /></span>
      </button>
      {t.status === 'open' && (held.length > 0 || t.watch_state) && <FollowStrip t={t} held={held} alerts={alerts} onAlert={onAlert} />}
      {open && <TradeDetail t={t} defs={defs} />}
    </div>
  )
}

/* ---- checked against the Thirty Turn strategy ------------------------------- */

const TT_BADGE: Record<string, { label: string; cls: string; tip: string }> = {
  match: { label: 'TT ✓', cls: 'border-up/50 bg-up/10 text-up', tip: 'Thirty Turn fired on his entry day' },
  near: { label: 'TT ≈', cls: 'border-up/40 text-up', tip: 'Thirty Turn fired within 2 days of his entry (his dates are estimated)' },
  early: { label: 'TT ←', cls: 'border-[#c264d4]/50 text-[#d692e2]', tip: 'Thirty Turn fired 3-6 bars earlier in the same pullback — he waited for a later turn-up' },
  miss: { label: 'TT ✗', cls: 'border-edge text-ink-muted', tip: 'No Thirty Turn signal around this entry' },
}

function TtBadge({ t }: { t: TraderTrade }) {
  const c = t.thirty_turn
  if (!c) return null
  const b = TT_BADGE[c.status]
  const when = c.signal_date ? ` — signal ${c.signal_date}${c.offset ? ` (${c.offset > 0 ? '+' : ''}${c.offset} bars)` : ''}` : ''
  const why = c.status === 'miss' && c.failed.length ? ` — failed: ${c.failed.join(', ')}` : ''
  return (
    <span title={`${b.tip}${when}${why}`} className={`rounded-full border px-1.5 py-px text-[10px] font-bold tabular-nums ${b.cls}`}>
      {b.label}
    </span>
  )
}

function TtLine({ t }: { t: TraderTrade }) {
  const c = t.thirty_turn
  if (!c) return null
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Thirty Turn Check</p>
      <p className="text-[12px] read-body">
        {c.status === 'match' && <>The strategy fired on his entry day ({c.signal_date}).</>}
        {c.status === 'near' && (
          <>
            The strategy fired {Math.abs(c.offset ?? 0)} bar{Math.abs(c.offset ?? 0) === 1 ? '' : 's'}{' '}
            {(c.offset ?? 0) < 0 ? 'before' : 'after'} his entry ({c.signal_date}) — inside the error of his estimated date.
          </>
        )}
        {c.status === 'early' && (
          <>
            The strategy fired {Math.abs(c.offset ?? 0)} bars earlier ({c.signal_date}) at {c.entry?.toFixed(2)} — his cost was{' '}
            <span className={(c.entry_gap_pct ?? 0) > 0 ? 'text-down' : 'text-up'}>
              {(c.entry_gap_pct ?? 0) > 0 ? '+' : ''}
              {c.entry_gap_pct}%
            </span>{' '}
            {(c.entry_gap_pct ?? 0) > 0 ? 'higher' : 'lower'}: same pullback, he waited for a later turn-up.
          </>
        )}
        {c.status === 'miss' && <>No signal around this entry. On his entry day it failed: {c.failed.join(' · ') || '—'}.</>}
        {c.valid === false && ' (Not a volatile name — the strategy would mark it invalid.)'}
      </p>
    </div>
  )
}

function ThirtyTurnCheckCard({ b }: { b: TraderBoard }) {
  const x = b.thirty_turn
  if (!x) return null
  const rows: [keyof typeof TT_BADGE, string][] = [
    ['match', 'Fired on his entry day'],
    ['near', 'Within 2 days'],
    ['early', 'Fired 3-6 bars earlier, same pullback'],
    ['miss', 'No signal'],
  ]
  const caught = x.match.n + x.near.n + x.early.n
  return (
    <Card
      title="Checked Against Thirty Turn"
      tip="Each of his entries run through the Thirty Turn detector (the strategy built from his own rules): did it fire on the day he bought, a couple of days off (his dates are estimated from story dates), earlier in the same pullback, or not at all — and how each group of his trades turned out."
    >
      <p className="mb-3 text-[13px] text-ink-2">
        <b className="text-ink">{caught} of {x.checked}</b> of his entries sit on a Thirty Turn pullback;{' '}
        {x.early.n} of those came 3-6 bars <i>after</i> the strategy&apos;s first turn-up.{' '}
        <GoLink href="#/strategies">The Strategy</GoLink>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px] tabular-nums">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
              <th className="py-1 text-left font-semibold">Thirty Turn</th>
              <th className="py-1 pl-3 text-right font-semibold">Trades</th>
              <th className="py-1 pl-3 text-right font-semibold">His Win Rate</th>
              <th className="py-1 pl-3 text-right font-semibold">His Avg</th>
              <th className="hidden py-1 pl-3 text-right font-semibold sm:table-cell">His Cost vs Signal</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, label]) => {
              const r = x[k as 'match' | 'near' | 'early' | 'miss']
              return (
                <tr key={k} className="border-t border-hairline">
                  <td className="py-1.5 pr-2">
                    <span className={`mr-2 rounded-full border px-1.5 py-px text-[10px] font-bold ${TT_BADGE[k].cls}`}>{TT_BADGE[k].label}</span>
                    <span className="text-ink-2">{label}</span>
                  </td>
                  <td className="py-1.5 pl-3 text-right">{r.n}</td>
                  <td className="whitespace-nowrap py-1.5 pl-3 text-right">{r.win_rate != null ? `${r.win_rate}%` : '—'} <span className="text-ink-muted">({r.wins}–{r.losses})</span></td>
                  <td className={`py-1.5 pl-3 text-right font-semibold ${(r.avg_pct ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>{pct(r.avg_pct)}</td>
                  <td className="hidden py-1.5 pl-3 text-right text-ink-muted sm:table-cell">{r.avg_entry_gap_pct != null ? pct(r.avg_entry_gap_pct) : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {x.miss_reasons.length > 0 && (
        <p className="mt-2 text-[11px] text-ink-muted">
          Where it missed, the rules his entry day failed: {x.miss_reasons.map((m) => `${m.rule} (${m.n})`).join(' · ')}.
        </p>
      )}
    </Card>
  )
}

/* ---- the tab --------------------------------------------------------------- */

export function TraderInsight({ account, focusVideo }: { account: Account; focusVideo?: string }) {
  const b = usePolling(() => getTraderBoard(TRADER), 600_000, [])
  // following him: your positions (paper + real) and your moomoo alerts
  const mine = useMyHoldings()
  const alerts = usePolling(getAlerts, 300_000)
  const [filter, setFilter] = useLocalState<string>('insight.mentor.filter', 'all')
  const [openId, setOpenId] = useState<number | null>(null)
  const trades = useMemo(() => {
    const all = b.data?.trades ?? []
    if (filter === 'win') return all.filter((t) => t.status === 'win')
    if (filter === 'loss') return all.filter((t) => t.status === 'loss')
    if (filter === 'unresolved') return all.filter((t) => t.status === 'open' || t.status === 'closed')
    return all
  }, [b.data, filter])
  const pg = usePager(trades, 'insight.mentor', filter)
  // A link to one trade ('trader:<id>', e.g. from a stock's What the Sources
  // Say): clear a filter that hides it, open its page and expand it.
  // A Journal entry's "Trade Log: #44" link does the same, then scrolls to it.
  const [jump, setJump] = useState<{ id: number; n: number } | null>(null)
  const linkId = focusVideo?.startsWith('trader:') ? Number(focusVideo.slice(7)) : null
  const focusId = jump?.id ?? linkId
  useEffect(() => {
    if (focusId == null || !b.data) return
    if (!b.data.trades.some((t) => t.id === focusId)) return
    const i = trades.findIndex((t) => t.id === focusId)
    if (i < 0) {
      setFilter('all')
      return
    }
    if (Math.floor(i / pg.size) !== pg.page) pg.go(Math.floor(i / pg.size))
    setOpenId(focusId)
    if (jump) requestAnimationFrame(() => document.getElementById(`iv-trader:${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, jump?.n, b.data, trades])

  if (b.error) return <ErrorNote onRetry={b.refresh}>{b.error}</ErrorNote>
  if (!b.data) return <SkeletonBar className="h-96 w-full" />
  const s = b.data.summary
  const all = b.data.trades
  const count = (f: (t: TraderTrade) => boolean) => all.filter(f).length

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 className="text-base font-semibold text-ink">Mentor Academy</h3>
          <span className="text-[12px] text-ink-muted">Instagram stories · his real moomoo trades</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <Kpi label="Win Rate" value={s.win_rate != null ? `${s.win_rate}%` : '—'} sub={`${s.wins} wins · ${s.losses} losses (known outcomes)`} tone={s.win_rate != null && s.win_rate >= 50 ? 'up' : undefined} />
          <Kpi label="Avg Win" value={pct(s.avg_win_pct)} sub="per winning trade" tone="up" />
          <Kpi label="Avg Loss" value={pct(s.avg_loss_pct)} sub="per losing trade" tone="down" />
          <Kpi label="Win / Loss Size" value={s.payoff != null ? `${s.payoff}×` : '—'} sub="avg win ÷ avg loss" />
          <Kpi label="Trades Logged" value={String(s.trades)} sub={`${s.open} with the exit not shown`} />
        </div>
      </div>

      <BlurredPicks trader={TRADER} account={account} />

      <StoryLog trader={TRADER} account={account} />

      <MentorJournal trader={TRADER} account={account} onTrade={(id) => setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }))}
        tradeLabel={(id) => {
          const t = all.find((x) => x.id === id)
          return t ? `${displayCode(t.code)} (${nice(t.entry_date)})` : `#${id}`
        }} />

      <Card
        title="Trade Log"
        tip="Every position from his stories. Tap a trade to see it on the chart with the EMAs his rules read, and which rules it met. Win rate counts only trades whose exit he showed."
      >
        <div ref={pg.top} className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <FilterPills
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All', count: all.length },
              { value: 'win', label: 'Wins', count: count((t) => t.status === 'win') },
              { value: 'loss', label: 'Losses', count: count((t) => t.status === 'loss') },
              { value: 'unresolved', label: 'Exit Not Shown', count: count((t) => t.status === 'open' || t.status === 'closed') },
            ]}
          />
          <span className="hidden text-[11px] text-ink-muted md:inline">Dots = the {b.data.rule_defs.length} entry rules, in playbook order</span>
        </div>
        <div className="hidden px-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-muted md:grid md:grid-cols-[7rem_6.5rem_minmax(0,1fr)_7rem_8.5rem_9rem] md:gap-x-3">
          <span>Ticker</span>
          <span>Bought</span>
          <span>Size · Stop</span>
          <span>Exit</span>
          <span>Result</span>
          <span className="justify-self-end">Rules Met</span>
        </div>
        <div className="space-y-2">
          {pg.rows.map((t) => (
            <TradeRow key={t.id} t={t} defs={b.data!.rule_defs} account={account}
              open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? null : t.id)}
              held={mine[t.code] ?? []} alerts={alerts.data ?? []} onAlert={alerts.refresh} />
          ))}
        </div>
        <Pager p={pg} className="mt-3" />
      </Card>

      {/* reference: how he trades, measured - folded until you want it */}
      <Fold id="playbook" title="His Playbook & Entry Rules" sub={`${s.trades} trades measured · the one rule that moves the odds: Turn-Up Day`}>
        <div className="@container/mentor">
          <div className="grid gap-4 @4xl/mentor:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Playbook b={b.data} />
            <RuleChart rules={s.rules} wins={s.wins} losses={s.losses} />
          </div>
        </div>
      </Fold>
      <Fold id="thirty" title="Checked Against Thirty Turn" sub="how many of his entries the app's Thirty Turn strategy would have caught">
        <ThirtyTurnCheckCard b={b.data} />
      </Fold>
    </div>
  )
}

/** A reference section folded to one line (open state remembered). */
function Fold({ id, title, sub, children }: { id: string; title: string; sub: string; children: React.ReactNode }) {
  const [open, setOpen] = useLocalState(`insight.mentor.fold.${id}`, false)
  return (
    <div className="space-y-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl border border-hairline bg-surface px-4 py-3 text-left hover:border-edge">
        <svg viewBox="0 0 16 16" fill="none" className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden>
          <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="text-[13px] font-semibold text-ink">{title}</span>
        <span className="text-[12px] text-ink-muted">{sub}</span>
        <span className="ml-auto text-[11.5px] font-medium text-brand">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && <div className="ui-rise">{children}</div>}
    </div>
  )
}
