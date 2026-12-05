import { useEffect, useState } from 'react'
import { getEarningsStock } from '../../api/client'
import { closeStockPeek, useStockPeek } from '../../lib/stockPeek'
import type { Account, EarningsCalItem, EarningsLatest, EarningsStockDetail } from '../../types'
import { Hint } from '../ui/Hint'
import { useScrollLock } from '../../hooks/useScrollLock'
import { TickerLink } from '../ui/TickerLink'
import { TickerLogo } from '../ui/TickerLogo'
import { BeatDots, VERDICT_META, pctFrac, pctRaw, saneSurprise } from './verdict'

// Seed the headline from the already-loaded board item so the verdict shows
// instantly; the fetched detail (reaction, YoY, history, analyst) streams in.
const seedLatest = (it: EarningsCalItem): EarningsLatest | null =>
  it.released
    ? {
        date: it.date,
        period: it.period,
        eps_actual: it.eps_actual,
        eps_predict: it.eps_predict,
        revenue_actual: it.revenue_actual,
        revenue_predict: it.revenue_predict,
        eps_beat: it.eps_beat,
        revenue_beat: it.revenue_beat,
        eps_surprise_pct: it.eps_surprise_pct,
        revenue_surprise_pct: it.revenue_surprise_pct,
        verdict: it.verdict,
        reaction_pct: null,
        yoy_revenue: null,
        yoy_eps: null,
      }
    : null

const money = (v: number | null | undefined) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`
  return `$${v.toLocaleString()}`
}

/** One reported quarter's price reaction, drawn as a bar growing left (down) or
 *  right (up) from a centre line — a compact "how it moved" history. */
function ReactionBar({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="text-[11px] text-ink-muted">—</span>
  const up = pct >= 0
  const w = Math.min(50, Math.abs(pct) * 100 * 3) // 1% ≈ 3px, capped
  return (
    <span className="relative flex h-3 w-full items-center">
      <span className="absolute left-1/2 h-full w-px bg-edge" />
      <span
        className={`absolute h-2 rounded-sm ${up ? 'bg-up' : 'bg-down'}`}
        style={up ? { left: '50%', width: w } : { right: '50%', width: w }}
      />
    </span>
  )
}

export function EarningsDetailDrawer({
  item,
  account,
  onClose,
}: {
  item: EarningsCalItem | null
  account: Account
  onClose: () => void
}) {
  const code = item?.code ?? null
  const [data, setData] = useState<EarningsStockDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  // When the user clicks a ticker in here it opens the Stock Quick-view peek
  // (which docks/overlays on the right, on top of this). Rather than fight for
  // the same space, this drawer yields — collapsing to a slim "switch back" tab
  // — so only one is in view at a time and you can flip between them.
  const peek = useStockPeek()
  const minimized = peek.target != null

  // Freeze the page behind the drawer while it's the front-most overlay. When
  // minimized behind a peek, that panel owns the lock instead.
  useScrollLock(!!code && !minimized)

  useEffect(() => {
    if (!code) return
    setData(null)
    setCopied(false)
    setLoading(true)
    let alive = true
    getEarningsStock(code)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [code])

  // Close on Escape while open — but while minimized behind a peek, Escape
  // belongs to the peek (it closes that and restores us), so we stand down.
  useEffect(() => {
    if (!code || minimized) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [code, onClose, minimized])

  if (!item || !code) return null

  // A stock peek is open on top — show only a switch-back tab. Clicking it
  // closes the peek, which brings this full drawer back.
  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => closeStockPeek()}
        title="Back to earnings detail"
        className="fixed left-0 top-1/2 z-40 flex -translate-y-1/2 items-center gap-1.5 rounded-r-xl border border-l-0 border-hairline bg-surface py-2.5 pl-2.5 pr-3 text-[13px] font-semibold text-ink-2 shadow-xl transition hover:text-ink"
      >
        <span aria-hidden className="text-ink-muted">‹</span>
        <TickerLogo symbol={item.symbol} size={16} />
        {item.symbol}
        <span className="text-[11px] font-normal text-ink-muted">earnings</span>
      </button>
    )
  }

  // Detail wins once loaded; until then fall back to the board item's headline.
  const L = data?.latest ?? seedLatest(item)
  const v = L?.verdict ? VERDICT_META[L.verdict] : null

  const copyPrompt = () => {
    if (!data) return
    void navigator.clipboard?.writeText(data.summarize_prompt).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-[440px] flex-col overflow-y-auto border-l border-hairline bg-surface shadow-2xl">
        {/* header */}
        <div className="sticky top-0 z-10 flex items-start gap-2 border-b border-hairline bg-surface px-4 py-3">
          <TickerLogo symbol={item.symbol} size={30} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <TickerLink code={code} account={account} className="text-lg font-bold">
                {item.symbol}
              </TickerLink>
              {(item.name ?? data?.name) && (
                <span className="min-w-0 truncate text-xs text-ink-muted">{item.name ?? data?.name}</span>
              )}
            </div>
            <div className="text-[11px] text-ink-muted">
              {L?.period ? `${L.period} · reported ${L.date}` : data?.next_date ? `Next: ${data.next_date}` : '—'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 cursor-pointer rounded border border-edge px-2 py-0.5 text-sm text-ink-muted hover:text-ink"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 px-4 py-4">
            {/* verdict + numbers — seeded from the board item, enriched on load */}
            {L && v ? (
              <div className={`rounded-xl border px-3.5 py-3 ${v.cls}`}>
                <div className="flex items-center gap-2">
                  <BeatDots eps={L.eps_beat} rev={L.revenue_beat} />
                  <span className="text-base font-black">{v.label}</span>
                  {L.reaction_pct != null && (
                    <span
                      className={`ml-auto text-sm font-bold ${L.reaction_pct >= 0 ? 'text-up' : 'text-down'}`}
                      title="Price reaction on the first session after the report"
                    >
                      {pctFrac(L.reaction_pct)} {L.reaction_pct >= 0 ? '▲' : '▼'}
                    </span>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-ink">
                  <Metric
                    label="EPS"
                    actual={L.eps_actual}
                    est={L.eps_predict}
                    surprise={L.eps_surprise_pct}
                    beat={L.eps_beat}
                    fmt={(x) => (x == null ? '—' : `${x}`)}
                  />
                  <Metric
                    label="Revenue"
                    actual={L.revenue_actual}
                    est={L.revenue_predict}
                    surprise={L.revenue_surprise_pct}
                    beat={L.revenue_beat}
                    fmt={money}
                  />
                </div>
                {(L.yoy_revenue != null || L.yoy_eps != null) && (
                  <div className="mt-2 flex gap-4 border-t border-current/15 pt-2 text-[11.5px] text-ink-2">
                    {L.yoy_revenue != null && <span>Revenue YoY <b className="text-ink">{pctRaw(L.yoy_revenue)}</b></span>}
                    {L.yoy_eps != null && <span>EPS YoY <b className="text-ink">{pctRaw(L.yoy_eps)}</b></span>}
                  </div>
                )}
              </div>
            ) : loading ? (
              <div className="rounded-xl border border-hairline bg-page px-3.5 py-3 text-sm text-ink-muted">
                Loading latest quarter…
              </div>
            ) : (
              <div className="rounded-xl border border-hairline bg-page px-3.5 py-3 text-sm text-ink-muted">
                No reported quarter yet{data?.next_date ? ` — next release ${data.next_date}.` : '.'}
              </div>
            )}

            {loading && !data && (
              <p className="text-center text-[12px] text-ink-muted">Loading history &amp; key points…</p>
            )}

            {/* key points */}
            {data && data.highlights.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-ink-2">Key Points</h4>
                  <button
                    type="button"
                    onClick={copyPrompt}
                    title="Copy a prompt to ask me for a written summary in chat"
                    className="cursor-pointer rounded-md border border-edge px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:border-ink-muted hover:text-ink"
                  >
                    {copied ? '✓ copied — ask in chat' : '✨ Summarize'}
                  </button>
                </div>
                <ul className="space-y-1">
                  {data.highlights.map((h, i) => (
                    <li key={i} className="flex gap-2 text-[13px] text-ink-2">
                      <span className="text-ink-muted">•</span>
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
                <Hint className="mt-1.5 text-[10.5px]">
                  Computed from the reported figures. Hit Summarize to copy a prompt for a written recap.
                </Hint>
              </div>
            )}

            {/* reaction history */}
            {data && data.history.length > 0 && (
              <div>
                <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-2">
                  Price Reaction History
                </h4>
                <div className="space-y-1">
                  {data.history.map((h) => (
                    <div key={h.date} className="grid grid-cols-[64px_1fr_52px] items-center gap-2 text-[11.5px]">
                      <span className="truncate text-ink-muted">{h.period ?? h.date}</span>
                      <ReactionBar pct={h.reaction_pct} />
                      <span
                        className={`text-right tabular-nums font-semibold ${
                          h.reaction_pct == null ? 'text-ink-muted' : h.reaction_pct >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {pctFrac(h.reaction_pct)}
                      </span>
                    </div>
                  ))}
                </div>
                <Hint className="mt-1.5 text-[10.5px]">
                  Move on the first session after each report.
                </Hint>
              </div>
            )}

            {/* analyst */}
            {data?.analyst && (data.analyst.target_avg != null || data.analyst.total != null) && (
              <div className="rounded-xl border border-hairline bg-page px-3.5 py-3">
                <h4 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-ink-2">Sell-Side</h4>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
                  {data.analyst.target_low != null && (
                    <span>
                      Target <b className="text-ink">${data.analyst.target_low}</b> –{' '}
                      <b className="text-ink">${data.analyst.target_high}</b> (avg{' '}
                      <b className="text-ink">${data.analyst.target_avg}</b>)
                    </span>
                  )}
                  {data.analyst.total != null && <span>{data.analyst.total} analysts</span>}
                </div>
              </div>
            )}
        </div>
      </div>
    </div>
  )
}

function Metric({
  label,
  actual,
  est,
  surprise,
  beat,
  fmt,
}: {
  label: string
  actual: number | null
  est: number | null
  surprise: number | null
  beat: boolean | null
  fmt: (v: number | null) => string
}) {
  return (
    <div className="rounded-lg bg-black/20 px-2.5 py-2">
      <div className="text-[10.5px] uppercase tracking-wide text-ink-muted">{label}</div>
      <div className="mt-0.5 text-[15px] font-bold text-ink">{fmt(actual)}</div>
      <div className="text-[11px] text-ink-muted">
        est {fmt(est)}
        {saneSurprise(surprise, est) != null && (
          <span className={`ml-1 font-semibold ${beat ? 'text-up' : 'text-down'}`}>{pctFrac(surprise)}</span>
        )}
      </div>
    </div>
  )
}
