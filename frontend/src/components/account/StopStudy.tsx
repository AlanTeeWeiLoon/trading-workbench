import type { StopStudy as Study } from '../../types'
import { InfoTip } from '../ui/Tooltip'

/* Trade Lessons -> Your Stops: where the protective stops sat, how each
 * distance fared, how deep the winners dipped before working (the noise a
 * stop has to survive), and the same trades replayed with other stops - in %
 * and in R (the same dollar risk on every trade: a wider stop means a
 * smaller position). Backend: trade_autopsy._stop_study. */

const pct = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const rate = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`)
// round first so -0.003 reads "0.00R" in neutral ink, not a red "-0.00R"
const r2 = (v: number) => Math.round(v * 100) / 100 || 0
const rFmt = (v: number | null | undefined) => (v == null ? '—' : `${r2(v) > 0 ? '+' : ''}${r2(v).toFixed(2)}R`)
const tone = (v: number | null | undefined) => (v == null ? 'text-ink-muted' : r2(v) > 0 ? 'text-up' : r2(v) < 0 ? 'text-down' : 'text-ink-2')
const atr = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)} ATR`)

/** The 0-3.5 ATR ruler: where winners dipped (shaded by how many), your
 *  usual stop and the recommended one. */
function DipRuler({ s, pickAtr }: { s: Study; pickAtr: number | null }) {
  const MAX = 3.5
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / MAX) * 100))}%`
  const d = s.winner_dip
  const marks: { v: number | null; label: string; cls: string; up?: boolean }[] = [
    { v: s.median_atr, label: `Your usual stop ${atr(s.median_atr)}`, cls: 'bg-down', up: true },
    { v: pickAtr, label: `Suggested ${atr(pickAtr)}`, cls: 'bg-up', up: true },
  ]
  return (
    <div className="pt-7 pb-9">
      <div className="relative h-3 rounded-full bg-page">
        {d.p90 != null && <div className="absolute inset-y-0 left-0 rounded-full bg-warn/15" style={{ width: x(d.p90) }} title={`9 in 10 winners dipped less than ${atr(d.p90)}`} />}
        {d.p75 != null && <div className="absolute inset-y-0 left-0 rounded-full bg-warn/30" style={{ width: x(d.p75) }} title={`3 in 4 winners dipped less than ${atr(d.p75)}`} />}
        {d.p50 != null && <div className="absolute inset-y-0 left-0 rounded-full bg-warn/55" style={{ width: x(d.p50) }} title={`Half the winners dipped less than ${atr(d.p50)}`} />}
        {marks.map(
          (m, k) =>
            m.v != null && (
              <div key={m.label} className="absolute -top-6 bottom-[-6px] w-0.5" style={{ left: x(m.v) }}>
                <span
                  className={`absolute ${k === 1 && s.median_atr != null && pickAtr != null && Math.abs(pickAtr - s.median_atr) < 1.4 ? 'top-[2.6rem]' : 'top-0'} whitespace-nowrap rounded px-1 text-[10.5px] font-semibold ${m.cls === 'bg-up' ? 'text-up' : 'text-down'}`}
                  style={(m.v as number) / MAX > 0.6 ? { right: 0 } : (m.v as number) / MAX < 0.25 ? { left: 0 } : { left: '50%', transform: 'translateX(-50%)' }}
                >
                  {m.label}
                </span>
                <span className={`absolute inset-x-0 top-4 bottom-2 ${m.cls}`} />
              </div>
            ),
        )}
        <div className="absolute inset-x-0 top-5 flex justify-between text-[10px] tabular-nums text-ink-muted">
          {[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** One highlighted fact: a big number, what it means, what to do. */
function KeyCard({ tone: t, label, value, sub, todo }: { tone: 'down' | 'warn' | 'up' | 'ink'; label: string; value: string; sub: React.ReactNode; todo?: string }) {
  const cls = { down: 'border-down/35 bg-down/[0.06]', warn: 'border-warn/40 bg-warn/[0.06]', up: 'border-up/35 bg-up/[0.06]', ink: 'border-hairline bg-page/40' }[t]
  const txt = { down: 'text-down', warn: 'text-warn', up: 'text-up', ink: 'text-ink' }[t]
  return (
    <div className={`flex min-w-0 flex-col rounded-xl border p-3 ${cls}`}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">{label}</p>
      <p className={`mt-0.5 text-[22px] font-bold leading-tight tabular-nums ${txt}`}>{value}</p>
      <p className="mt-1 text-[12px] text-ink-2">{sub}</p>
      {todo && <p className="mt-auto pt-2 text-[12px] font-semibold text-ink">→ {todo}</p>}
    </div>
  )
}

export function StopStudy({ s }: { s: Study }) {
  if (!s || s.trades < 5) return null
  // A bracket trader's verdict comes from the whole-bracket replay (a wider
  // stop also has to reach a wider target); the exit-kept replay only shows.
  const pick = s.bracket ? null : s.best_r
  const pickAtr = pick && pick.key !== 'swing' ? Number(pick.key) : null
  const actual = s.replay.find((r) => r.key === 'actual')
  const d = s.winner_dip
  const tight = s.buckets.filter((b) => b.key === 'Under 0.5 ATR' || b.key === '0.5-1 ATR')
  const tightN = tight.reduce((a, b) => a + b.trades, 0)
  const tightHit = tight.reduce((a, b) => a + b.stop_hit, 0)
  const tightShaken = tight.reduce((a, b) => a + b.shaken, 0)
  const typical = s.typical_atr_pct
  const br = s.bracket
  const brPick = br?.pick ? br.rows.find((r) => r.key === br.pick) : null
  const brBest = br ? br.rows.find((r) => r.key === br.best) : null
  const later = br?.halves[br.halves.length - 1]

  // the one-line verdict
  const verdict = brPick
    ? { tone: 'up' as const, head: `Move to ${brPick.label}`, why: `It beat your own bracket by ${rFmt(brPick.edge)} a trade, and still did without its 3 best trades.` }
    : br
      ? { tone: 'ink' as const, head: 'Keep Your Stop', why: `No wider stop beat yours by more than luck${brBest?.edge != null ? ` - the best, ${brBest.label}, made ${rFmt(brBest.edge)} a trade but that could be anything from ${rFmt(brBest.lo)} to ${rFmt(brBest.hi)}` : ''}.` }
      : pick
        ? { tone: 'up' as const, head: `Put Stops ${pick.key === 'swing' ? 'Under The Swing Low' : `${pick.key} ATR Under The Buy`}`, why: `The typical trade made ${rFmt(pick.med_r)} that way, against ${rFmt(actual?.med_r)} with your own stops.` }
        : { tone: 'ink' as const, head: 'Keep Your Stop', why: 'No other distance did clearly better on these trades.' }

  return (
    <section className="ui-rise rounded-2xl border border-hairline bg-surface p-4 sm:p-5">
      <h3 className="mb-3 flex items-center gap-1.5 text-[15px] font-bold text-ink">
        Your Stops
        <InfoTip
          content={
            "Where each position's protective stop sat (the first stop order under the buy) and what other distances would have done.\n**ATR**: the stock's average daily range - a stop distance that means the same on a calm and a wild stock.\n**R**: the result divided by the stop distance - what you make when every trade risks the same dollars (a wider stop means fewer shares).\n**Replay**: out at the stop if a low reached it before your sale, else your own exit; a trade your stop closed that the wider one kept is held up to 20 more days."
          }
        />
      </h3>

      {/* 1. the verdict */}
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3 ${verdict.tone === 'up' ? 'border-up/45 bg-up/[0.07]' : 'border-brand/35 bg-brand/[0.06]'}`}>
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-muted">Verdict</span>
        <span className={`text-[17px] font-bold ${verdict.tone === 'up' ? 'text-up' : 'text-brand'}`}>{verdict.head}</span>
        <span className="min-w-0 basis-full text-[12.5px] text-ink-2 sm:basis-0 sm:flex-1">{verdict.why}</span>
      </div>

      {/* 2. what you need to know, highlighted */}
      <div className="mt-3 grid gap-3 @2xl/lessons:grid-cols-3">
        {tightN > 0 && (
          <KeyCard
            tone="down"
            label="Too-Tight Stops Get Hit"
            value={`${tightHit} of ${tightN}`}
            sub={<>stops <b className="text-ink">under 1 ATR</b> were hit{tightShaken > 0 && <> - and {tightShaken} of those stocks were back above your buy within 10 days</>}.</>}
            todo="Never set a stop closer than 1 ATR."
          />
        )}
        <KeyCard
          tone={s.no_stop > s.with_stop / 3 ? 'warn' : 'ink'}
          label="Your Usual Stop"
          value={s.median_atr != null ? `${s.median_atr.toFixed(1)} ATR` : '—'}
          sub={<>about <b className="text-ink">{s.median_pct?.toFixed(1)}%</b> under the buy. {s.with_stop} of {s.trades} trades had one; <b className={s.no_stop ? 'text-warn' : 'text-ink'}>{s.no_stop} had none</b>.</>}
          todo={s.no_stop ? 'Place the stop order together with every buy.' : undefined}
        />
        {later && later.yours != null ? (
          <KeyCard
            tone={later.yours < 0 ? 'down' : 'up'}
            label="Where Recent Losses Come From"
            value={rFmt(later.yours)}
            sub={<>a trade over your last <b className="text-ink">{later.trades}</b> bracket trades - and {rFmt(later.best)} with the best wider stop. {later.yours < 0 && later.best != null && later.best < 0 ? 'Every stop lost, so it is the entries, not the stop.' : ''}</>}
            todo={later.yours < 0 ? 'Fix the entries - see Fix These above.' : undefined}
          />
        ) : (
          <KeyCard
            tone="ink"
            label="Winners Dip First"
            value={atr(d.p50)}
            sub={<>is how far half your winners fell before working; 1 in 4 fell more than {atr(d.p75)}.</>}
          />
        )}
      </div>

      {/* 3. the picture: how deep winners dip vs where your stop sits */}
      <div className="mt-4 rounded-xl border border-hairline bg-page/30 px-4 pt-3">
        <p className="text-[12.5px] font-semibold text-ink">How Far Your Winners Dipped Before Working</p>
        <p className="text-[11.5px] text-ink-muted">
          Half dipped up to <b className="text-ink">{atr(d.p50)}</b>, 1 in 4 more than <b className="text-ink">{atr(d.p75)}</b> ({d.n} winners). A stop inside the shaded zone gets hit by trades that would have worked.
        </p>
        <DipRuler s={s} pickAtr={pickAtr} />
      </div>

      {/* 4. the numbers behind it, folded */}
      <details className="group mt-3">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-[12px] font-semibold text-ink-muted hover:text-ink">
          <svg viewBox="0 0 16 16" fill="none" className="h-3 w-3 transition-transform group-open:rotate-90" aria-hidden>
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Show The Numbers
          <span className="font-normal">· every stop distance, replayed on your trades</span>
        </summary>
        <div className="ui-rise mt-3 space-y-5">
          <div className="grid gap-5 @4xl/lessons:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1 text-[12.5px] font-semibold text-ink">How Each Stop Distance Did</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[24rem] text-[12px]">
                  <thead>
                    <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                      <th className="pb-1 font-medium">Your Stop</th>
                      <th className="pb-1 text-right font-medium">Trades</th>
                      <th className="pb-1 text-right font-medium">Stopped</th>
                      <th className="pb-1 text-right font-medium" title="Sold, then back above the buy within 10 days">Shaken Out</th>
                      <th className="pb-1 text-right font-medium">Win</th>
                      <th className="pb-1 text-right font-medium">Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.buckets.map((b) => (
                      <tr key={b.key} className="border-t border-hairline/70">
                        <td className="py-1 font-semibold text-ink">{b.key}</td>
                        <td className="py-1 text-right tabular-nums text-ink-2">{b.trades}</td>
                        <td className={`py-1 text-right tabular-nums ${(b.hit_rate ?? 0) >= 0.7 ? 'font-semibold text-down' : 'text-ink-2'}`}>{rate(b.hit_rate)}</td>
                        <td className={`py-1 text-right tabular-nums ${(b.shaken_rate ?? 0) >= 0.3 ? 'font-semibold text-warn' : 'text-ink-2'}`}>{rate(b.shaken_rate)}</td>
                        <td className="py-1 text-right tabular-nums text-ink-2">{rate(b.win_rate)}</td>
                        <td className={`py-1 text-right tabular-nums font-semibold ${tone(b.avg_ret)}`}>{pct(b.avg_ret)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="min-w-0">
              <p className="mb-1 text-[12.5px] font-semibold text-ink">The Same Trades, Other Stops <span className="font-normal text-ink-muted">(your exit kept)</span></p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[26rem] text-[12px]">
                  <thead>
                    <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
                      <th className="pb-1 font-medium">Stop</th>
                      <th className="pb-1 text-right font-medium">Stopped</th>
                      <th className="pb-1 text-right font-medium">Win</th>
                      <th className="pb-1 text-right font-medium" title="The middle trade, in R">Typical</th>
                      <th className="pb-1 text-right font-medium" title="Average R without the top and bottom 5% (a few huge winners can carry a plain average)">Avg R</th>
                      <th className="pb-1 text-right font-medium" title="Average % return (positions the same size)">Avg %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.replay.map((r) => {
                      const isPick = pick && r.key === pick.key
                      const isMe = r.key === 'actual'
                      return (
                        <tr key={r.key} className={`border-t border-hairline/70 ${isPick ? 'bg-up/10' : isMe ? 'bg-page' : ''}`}>
                          <td className={`py-1 pl-1 ${isPick || isMe ? 'font-bold text-ink' : 'text-ink-2'}`}>
                            {r.label}
                            {isPick && <span className="ml-1.5 rounded-full border border-up/50 px-1.5 text-[10px] text-up">Suggested</span>}
                          </td>
                          <td className="py-1 text-right tabular-nums text-ink-2">{r.trades ? Math.round((r.stopped / r.trades) * 100) : 0}%</td>
                          <td className="py-1 text-right tabular-nums text-ink-2">{rate(r.win_rate)}</td>
                          <td className={`py-1 text-right tabular-nums ${tone(r.med_r)}`}>{rFmt(r.med_r)}</td>
                          <td className={`py-1 text-right tabular-nums font-semibold ${tone(r.trim_r)}`}>{rFmt(r.trim_r)}</td>
                          <td className={`py-1 pr-1 text-right tabular-nums ${tone(r.trim_ret)}`}>{pct(r.trim_ret)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {actual?.r_trades != null && <p className="mt-1 text-[11px] text-ink-muted">As Traded R uses the {actual.r_trades} trades that had a stop (its distance = 1R).{pickAtr != null && typical != null && ` ${pickAtr} ATR is about ${(pickAtr * typical).toFixed(0)}% on your typical stock.`}</p>}
            </div>
          </div>
          {br && <BracketVerdict b={br} />}
        </div>
      </details>
    </section>
  )
}

/** Your $-risk bracket (stop + take-profit placed with the buy) replayed
 *  whole against wider ATR stops, same dollar risk. A distance is suggested
 *  only once it beats yours beyond chance (backend `_bracket_study`). */
function BracketVerdict({ b }: { b: NonNullable<Study['bracket']> }) {
  const money = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(0)}`)
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] font-semibold text-ink">Your Bracket, Replayed Whole <span className="font-normal text-ink-muted">(stop + target together - what the verdict uses)</span></p>
      <p className="mb-2 text-[11.5px] text-ink-muted">
        {b.trades} trades went in with a stop and a take-profit (typically {b.your_target_r?.toFixed(1)}R). Each is replayed on the daily chart with the same
        dollar risk, so a wider stop means fewer shares AND a target that is further away. The replay matched {b.validated} of {b.validated_of} of your
        real stop / target outcomes. Nothing hit in {b.hold_cap} trading days = out at that close.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-[12px]">
          <thead>
            <tr className="text-left text-[10.5px] uppercase tracking-wider text-ink-muted">
              <th className="pb-1 font-medium">Setup</th>
              <th className="pb-1 text-right font-medium">Win</th>
              <th className="pb-1 text-right font-medium">Stopped</th>
              <th className="pb-1 text-right font-medium">Avg R</th>
              <th className="pb-1 text-right font-medium" title="All trades together at your typical dollar risk, before fees">Total</th>
              <th className="pb-1 text-right font-medium" title="Per trade vs your own bracket, with the range it could really be (95%)">Edge vs Yours</th>
              <th className="pb-1 text-right font-medium" title="The edge with its 3 best trades left out">Without Top 3</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => {
              const me = r.key === 'yours'
              return (
                <tr key={r.key} className={`border-t border-hairline/70 ${r.proven ? 'bg-up/10' : me ? 'bg-page' : ''}`}>
                  <td className={`py-1 pl-1 ${me || r.proven ? 'font-bold text-ink' : 'text-ink-2'}`}>
                    {r.label}
                    {r.proven && <span className="ml-1.5 rounded-full border border-up/50 px-1.5 text-[10px] text-up">Proven</span>}
                  </td>
                  <td className="py-1 text-right tabular-nums text-ink-2">{rate(r.win_rate)}</td>
                  <td className="py-1 text-right tabular-nums text-ink-2">{r.stopped}</td>
                  <td className={`py-1 text-right tabular-nums font-semibold ${tone(r.avg_r)}`}>{rFmt(r.avg_r)}</td>
                  <td className={`py-1 text-right tabular-nums ${tone(r.dollars)}`} data-money>{money(r.dollars)}</td>
                  <td className="py-1 text-right tabular-nums text-ink-2">
                    {me ? '—' : (
                      <>
                        <span className={tone(r.edge)}>{rFmt(r.edge)}</span>
                        <span className="ml-1 text-[10.5px] text-ink-muted">({rFmt(r.lo)} to {rFmt(r.hi)})</span>
                      </>
                    )}
                  </td>
                  <td className={`py-1 pr-1 text-right tabular-nums ${me ? 'text-ink-muted' : tone(r.edge_wo_top3)}`}>{me ? '—' : rFmt(r.edge_wo_top3)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

    </div>
  )
}
