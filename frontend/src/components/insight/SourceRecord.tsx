import type { SourceScoreboard } from '../../types'
import { Tooltip } from '../ui/Tooltip'

/** The horizon shown inline. These are daily market-wrap videos, so their calls
 *  are short-term by nature; 5 days also resolves fastest, which means the
 *  largest decided sample and the least "pending" — the other horizons are one
 *  hover away. */
const HEADLINE = 5

const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${Math.round(v * 100)}%`

function tone(wr: number | null, scored: number, min: number): string {
  if (wr == null || scored < min) return 'text-ink-2' // too thin to call good or bad
  const p = wr * 100
  return p >= 55 ? 'text-up' : p >= 45 ? 'text-warn' : 'text-down'
}

/** A source's measured record, inline beside its videos — so the channel's
 *  track record is visible while you're reading what it said, not only on the
 *  Accuracy page. Always shows the sample size: a rate without its n is exactly
 *  the number people over-read. Clicking through opens Source Accuracy already
 *  filtered to this source. */
export function SourceRecord({
  board,
  source,
}: {
  board: SourceScoreboard | null
  source: string | null | undefined
}) {
  if (!board || !source) return null
  const s = board.sources.find((x) => x.source === source)
  if (!s) return null
  const i = board.horizons.indexOf(HEADLINE)
  const cell = s.overall[i < 0 ? 0 : i]
  if (!cell || cell.scored === 0) {
    return (
      <span className="text-[11px] text-ink-muted" title="No call of this source has resolved yet.">
        no scored calls yet
      </span>
    )
  }
  const thin = cell.scored < board.min_scored

  return (
    <Tooltip
      side="bottom"
      // The badge sits at the far right of its row, so open leftward from its
      // own right edge — a centred box overhangs the panel and gets clipped.
      align="end"
      maxWidth="21rem"
      content={
        <div className="space-y-1.5 text-[11.5px]">
          <p className="font-semibold text-ink">{source} — measured record</p>
          <table className="w-full tabular-nums">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-ink-muted">
                <th className="pr-3 text-left font-semibold">Days</th>
                <th className="pr-3 text-right font-semibold">Win</th>
                <th className="pr-3 text-right font-semibold">Hits</th>
                <th className="text-right font-semibold">95% range</th>
              </tr>
            </thead>
            <tbody>
              {board.horizons.map((h, hi) => {
                const c = s.overall[hi]
                return (
                  <tr key={h}>
                    <td className="pr-3 text-ink-muted">{h}d</td>
                    {/* The win rate carries the app's usual 55/45 colouring, and
                        the confidence range its own hue — so the number you act
                        on and the number that says how much to trust it don't
                        read as the same thing. */}
                    <td
                      className={`pr-3 text-right font-bold ${tone(
                        c?.win_rate ?? null,
                        c?.scored ?? 0,
                        board.min_scored,
                      )}`}
                    >
                      {pct(c?.win_rate ?? null)}
                    </td>
                    <td className="pr-3 text-right text-ink-2">
                      {c ? `${c.hits}/${c.scored}` : '—'}
                    </td>
                    <td className="text-right" style={{ color: '#a78bfa' }}>
                      {c?.win_rate != null ? `${pct(c.wilson_lo)}–${pct(c.wilson_hi)}` : ''}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="text-ink-muted">
            <span className="text-up">Hit</span> = price reached the side they called
            before the other, within that many trading days.{' '}
            <span className="text-ink-2">Flat</span> calls ({cell.flat}) aren&rsquo;t
            counted either way.
          </p>
          {thin && (
            <p className="text-warn">
              Only {cell.scored} decided calls — too few to read as skill yet.
            </p>
          )}
          <p className="text-ink-muted">Click to see every call →</p>
        </div>
      }
    >
      <a
        href={`#/accuracy/${encodeURIComponent(source)}`}
        title={`Open Source Accuracy, filtered to ${source}`}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-hairline px-2 py-0.5 text-[11px] hover:border-edge"
      >
        <span className="text-ink-muted">{HEADLINE}d</span>
        <span className={`font-bold tabular-nums ${tone(cell.win_rate, cell.scored, board.min_scored)}`}>
          {pct(cell.win_rate)}
        </span>
        <span className="tabular-nums text-ink-muted">
          {cell.hits}/{cell.scored}
        </span>
        {cell.beat_market_rate != null && (
          <>
            <span className="text-hairline">·</span>
            <span className="text-ink-muted">
              beat SPY {pct(cell.beat_market_rate)}
            </span>
          </>
        )}
        {thin && <span className="text-warn" title="Small sample">·  thin</span>}
      </a>
    </Tooltip>
  )
}
