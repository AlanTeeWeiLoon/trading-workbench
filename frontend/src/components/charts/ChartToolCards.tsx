import { useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import { money } from '../../lib/format'
import type { ChartSignal } from '../../types'
import { Modal } from '../ui/Modal'
import { GuideArt, type ArtKind } from './ChartGuideArt'

/* The chart tools' companions: the strategy registry the Signals row marks,
 * the card a clicked signal opens, the Position calculator, and the
 * How To Use guide. Kept out of Charts.tsx, which is big enough already. */

/** The strategies the Signals row can mark, with the marker's short name. */
export const SIGNAL_STRATS: { id: ChartSignal['strategy']; label: string; short: string; color: string; what: string }[] = [
  { id: 'thirty_turn', label: 'Thirty Turn', short: 'TT', color: '#e8a33d', what: "Mentor's EMA30 pullback turned back up" },
  { id: 'bounce', label: 'Bounce', short: 'B', color: '#4f9cf0', what: 'a reversal candle bounced off a rising EMA' },
  { id: 'breakout_from_base', label: 'BFB', short: 'BFB', color: '#3fc1b0', what: 'price broke out of a flat-top base' },
  { id: 'bullish_force_strike', label: 'Force Strike', short: 'FS', color: '#b48af0', what: 'a false break under support snapped back' },
]
export const SIG_BY_ID = Object.fromEntries(SIGNAL_STRATS.map((x) => [x.id, x])) as Record<
  ChartSignal['strategy'],
  (typeof SIGNAL_STRATS)[number]
>

const pct = (a: number, b: number) => {
  const v = ((a - b) / b) * 100
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
}

/** What a clicked signal marker was: its rule read, the plan, and whether every
 *  rule held. Its entry / stop / target are drawn on the chart meanwhile. */
export function SignalCard({ sig, onClose }: { sig: ChartSignal; onClose: () => void }) {
  const meta = SIG_BY_ID[sig.strategy]
  const rr = sig.entry != null && sig.stop != null && sig.target != null && sig.entry !== sig.stop
    ? Math.abs(sig.target - sig.entry) / Math.abs(sig.entry - sig.stop)
    : null
  const box = useRef<HTMLDivElement>(null)
  useDismiss(box, onClose, { root: () => box.current?.parentElement ?? null })
  return (
    <div
      ref={box}
      onMouseDown={(e) => e.stopPropagation()}
      className="sig-card absolute left-1/2 top-2 z-30 w-64 -translate-x-1/2 rounded-lg border bg-page/95 p-2.5 text-[11px] shadow-xl backdrop-blur"
      style={{ borderColor: meta.color }}
    >
      <div className="flex items-start gap-2">
        <p className="font-semibold" style={{ color: meta.color }}>
          ▲ {meta.label}
          {sig.direction === 'SHORT' ? ' (short)' : ''} <span className="font-normal text-ink-muted">· {sig.date}</span>
        </p>
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto cursor-pointer text-ink-muted hover:text-ink">
          ✕
        </button>
      </div>
      <p className="mt-1 text-ink-2">{sig.note}</p>
      <div className="mt-1.5 grid grid-cols-3 gap-1 tabular-nums">
        <span>
          <span className="block text-[9.5px] uppercase tracking-wider text-ink-muted">Entry</span>
          {sig.entry != null ? money(sig.entry) : '—'}
        </span>
        <span className="text-down">
          <span className="block text-[9.5px] uppercase tracking-wider text-ink-muted">Stop</span>
          {sig.stop != null ? money(sig.stop) : '—'}
        </span>
        <span className="text-up">
          <span className="block text-[9.5px] uppercase tracking-wider text-ink-muted">Target</span>
          {sig.target != null ? money(sig.target) : '—'}
        </span>
      </div>
      <p className={`mt-1.5 ${sig.valid ? 'text-up' : 'text-warn'}`}>
        {sig.valid ? '✓ Every rule held — a full signal.' : '⚠ The pattern formed, but a context rule was missing (faded marker).'}
        {rr != null && <span className="text-ink-muted"> · {rr.toFixed(1)}R target</span>}
      </p>
    </div>
  )
}

/** The Position tool's calculator: shares for the dollar risk you set, the
 *  position size, and the 1R / 2R / 3R targets. Nothing is saved or ordered. */
export function PositionCard({
  entry,
  stop,
  lv,
  risk,
  setRisk,
  onClose,
}: {
  entry: number
  stop: number
  lv: { dir: number; risk: number; shares: number; value: number; stopPct: number; t: number[] }
  risk: number
  setRisk: (n: number) => void
  onClose: () => void
}) {
  const long = lv.dir > 0
  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute right-3 top-2 z-30 w-60 rounded-lg border border-edge bg-page/95 p-2.5 text-[11px] shadow-xl backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <p className={`font-semibold ${long ? 'text-up' : 'text-down'}`}>{long ? 'Long' : 'Short'} Position</p>
        <button type="button" onClick={onClose} aria-label="Clear the position" className="ml-auto cursor-pointer text-ink-muted hover:text-ink">
          ✕
        </button>
      </div>
      <label className="mt-1.5 flex items-center gap-2">
        <span className="text-ink-muted">Risk per trade $</span>
        <input
          value={String(risk)}
          inputMode="numeric"
          onChange={(e) => setRisk(Number(e.target.value.replace(/[^0-9]/g, '')) || 0)}
          title="The most you're willing to lose if the stop is hit. Saved on this device."
          className="w-20 rounded border border-hairline bg-surface px-1.5 py-0.5 text-right text-xs tabular-nums text-ink outline-none focus:border-edge"
        />
      </label>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
        <span className="text-ink-muted">Shares</span>
        <span className="text-right text-sm font-semibold text-ink">{lv.shares.toLocaleString()}</span>
        <span className="text-ink-muted">Position size</span>
        <span className="text-right text-ink-2">{money(lv.value)}</span>
        <span className="text-ink-muted">Entry</span>
        <span className="text-right text-ink-2">{money(entry)}</span>
        <span className="text-ink-muted">Stop</span>
        <span className="text-right text-down">
          {money(stop)} ({lv.stopPct.toFixed(1)}%)
        </span>
        {lv.t.map((t, k) => (
          <span key={k} className="contents">
            <span className="text-ink-muted">{k + 1}R target</span>
            <span className={`text-right ${k === 1 ? 'font-semibold text-up' : 'text-up/80'}`}>
              {money(t)} ({pct(t, entry)})
            </span>
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[10px] text-ink-muted">
        Risk ${risk.toLocaleString()} ÷ {money(lv.risk)} a share. Pick ⇅ Position again to redraw.
      </p>
    </div>
  )
}

type GuideTool = { name: string; art: ArtKind; click: string; look: string; used?: string }
type GuideCat = { id: string; label: string; icon: string; color: string; blurb: string; tools: GuideTool[] }

const CATS: GuideCat[] = [
  {
    id: 'averages',
    label: 'Averages',
    icon: '〰',
    color: '#4f9cf0',
    blurb: 'Trend lines that follow price',
    tools: [
      {
        name: 'SMA / EMA',
        art: 'ma',
        click: 'A period number to draw it · ⚙ Periods to pick your own',
        look: 'Price above rising lines = uptrend',
        used: 'Bounce · Thirty Turn · QMI',
      },
    ],
  },
  {
    id: 'levels',
    label: 'Levels',
    icon: '═',
    color: '#b18aed',
    blurb: 'Prices that matter, across the chart',
    tools: [
      { name: 'Fair Value', art: 'fair', click: 'Fair Value / Morningstar FV', look: 'Far under = cheap · far over = stretched' },
      { name: '52W High / Low', art: 'hi52', click: '52W High / Low (pill = % from high)', look: '5–50% under the high for Thirty Turn', used: 'Thirty Turn · QMI' },
      { name: '1R / 2R', art: 'rungs', click: 'Shown with a selected trade', look: 'Each rung = one more unit of risk' },
      { name: 'Alerts', art: 'alert', click: 'Double-click the chart at a price', look: 'Pink lines = your live alerts · drag to move' },
    ],
  },
  {
    id: 'indicators',
    label: 'Indicators',
    icon: '∿',
    color: '#c084d8',
    blurb: 'Panes under the chart · ⚙ Settings for periods',
    tools: [
      { name: 'Volume', art: 'volume', click: 'Volume', look: 'Bright bar = 1.5× normal volume — big buyers', used: 'BFB · QMI' },
      { name: 'ATR', art: 'atr', click: 'ATR', look: 'Over the 4% line = volatile enough', used: 'Thirty Turn' },
      { name: 'RS vs SPY', art: 'rs', click: 'RS vs SPY (Daily / Weekly)', look: 'Rising line = beating the market', used: 'QMI · Mentor' },
      { name: 'Big Money', art: 'rs', click: 'Big Money (Daily / Weekly)', look: 'Price up while the blue line falls = big money selling into it' },
      { name: 'Bollinger Bands', art: 'bb', click: 'BB', look: 'Bands squeeze tight → a big move next' },
      { name: 'RSI · Stoch · MACD', art: 'osc', click: 'RSI / Stoch / MACD', look: 'Over 70 stretched · under 30 washed out' },
    ],
  },
  {
    id: 'signals',
    label: 'Signals',
    icon: '▲',
    color: '#e8a33d',
    blurb: 'Where the strategies fired on this stock',
    tools: [
      {
        name: 'Strategy markers',
        art: 'signals',
        click: 'Thirty Turn / Bounce / BFB / Force Strike · then click a ▲',
        look: 'Bright = every rule held · faded = one missing',
        used: 'Strategies · Backtest',
      },
      { name: 'Candles', art: 'candles', click: 'Candles · hover a dot for its name', look: 'Green under = bullish · red over = bearish', used: 'Learn → Candlesticks' },
      { name: 'Trend Template', art: 'template', click: 'Trend Template (Daily)', look: 'Green stretch = healthy uptrend · pill = today ✓/✗', used: 'QMI · Thirty Turn' },
    ],
  },
  {
    id: 'draw',
    label: 'Draw',
    icon: '✎',
    color: '#3fc1b0',
    blurb: 'What your next click on the chart does',
    tools: [
      { name: '⇅ Position', art: 'position', click: 'Press at the entry, drag to the stop', look: 'Shares for your $ risk + 1R / 2R / 3R', used: 'Every strategy · Mentor 5–6% stop' },
      { name: '— Line', art: 'line', click: 'Click once on the chart', look: 'Support and resistance levels' },
      { name: '╱ Trend', art: 'trend', click: 'Click one bar, then another', look: 'Trend lines and channels' },
      { name: '⬚ Measure', art: 'measure', click: 'Drag a box', look: '% move and how many days' },
      { name: '🧲 Magnet', art: 'magnet', click: 'Magnet on', look: 'Points snap to a candle’s O / H / L / C' },
    ],
  },
]

const RECIPES: { title: string; art: ArtKind; steps: [string, string][] }[] = [
  {
    title: 'Check a Thirty Turn setup',
    art: 'signals',
    steps: [
      ['Averages', 'EMA 30 on'],
      ['Signals', 'Thirty Turn + Trend Template'],
      ['Indicators', 'ATR over 4%?'],
      ['Levels', '5–50% under the 52W high?'],
      ['Chart', 'Click the newest TT ▲'],
    ],
  },
  {
    title: 'Size a trade before you buy',
    art: 'position',
    steps: [
      ['Draw', '⇅ Position'],
      ['Chart', 'Drag entry → stop'],
      ['Card', 'Type your risk $'],
      ['Chart', 'Double-click 2R for an alert'],
    ],
  },
  {
    title: 'Find a market leader',
    art: 'rs',
    steps: [
      ['Indicators', 'RS vs SPY + Volume'],
      ['Look for', 'RS rising while SPY dips'],
      ['Look for', 'Bright volume on up days'],
    ],
  },
]

function ToolCard({ t, color }: { t: GuideTool; color: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-hairline bg-page/40">
      <div className="border-b border-hairline bg-[#141413] px-2 pt-2">
        <GuideArt kind={t.art} />
      </div>
      <div className="space-y-1 p-2.5">
        <p className="text-[12.5px] font-semibold text-ink">{t.name}</p>
        <p className="flex gap-1.5 text-[11.5px] text-ink-2">
          <span className="shrink-0 rounded bg-surface px-1 text-[9.5px] font-bold uppercase leading-4 tracking-wider text-ink-muted">Click</span>
          {t.click}
        </p>
        <p className="flex gap-1.5 text-[11.5px] text-ink-2">
          <span className="shrink-0 rounded px-1 text-[9.5px] font-bold uppercase leading-4 tracking-wider" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)` }}>
            Look
          </span>
          {t.look}
        </p>
        {t.used && <p className="text-[10.5px] text-ink-muted">Used by {t.used}</p>}
      </div>
    </div>
  )
}

/** How every tool on the chart works — opened from "? How To Use". Category
 *  tabs, and for each tool a picture of what it looks like + one line on what
 *  to click and one on what to look for. */
export function ChartGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState('start')
  const cat = CATS.find((c) => c.id === tab)
  return (
    <Modal open={open} onClose={onClose} title="Chart Tools — How To Use" subtitle="Pick a category. Each card shows what the tool looks like on the chart." width="max-w-4xl">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {[{ id: 'start', label: 'Quick Start', icon: '★', color: '#e8e6e1' }, ...CATS].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setTab(c.id)}
              aria-pressed={tab === c.id}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                tab === c.id ? 'text-ink' : 'border-hairline text-ink-muted hover:border-edge hover:text-ink-2'
              }`}
              style={tab === c.id ? { borderColor: c.color, backgroundColor: `color-mix(in srgb, ${c.color} 14%, transparent)` } : undefined}
            >
              <span style={{ color: c.color }}>{c.icon}</span>
              {c.label}
            </button>
          ))}
        </div>

        {tab === 'start' ? (
          <div className="space-y-4">
            {/* The panel at a glance: one tile per row, each opens its tab. */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {CATS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setTab(c.id)}
                  className="cursor-pointer rounded-lg border border-hairline bg-page/40 p-2.5 text-left transition hover:border-edge"
                  style={{ borderTopColor: c.color, borderTopWidth: 2 }}
                >
                  <span className="text-lg leading-none" style={{ color: c.color }}>
                    {c.icon}
                  </span>
                  <p className="mt-1 text-xs font-semibold text-ink">{c.label}</p>
                  <p className="text-[10.5px] leading-snug text-ink-muted">{c.blurb}</p>
                </button>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {RECIPES.map((r) => (
                <div key={r.title} className="overflow-hidden rounded-lg border border-hairline bg-page/40">
                  <div className="border-b border-hairline bg-[#141413] px-2 pt-2">
                    <GuideArt kind={r.art} />
                  </div>
                  <div className="p-2.5">
                    <p className="text-[12.5px] font-semibold text-ink">{r.title}</p>
                    <ol className="mt-2 space-y-1.5">
                      {r.steps.map(([where, what], i) => (
                        <li key={i} className="flex items-center gap-2 text-[11.5px]">
                          <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-edge text-[9.5px] font-bold text-ink">{i + 1}</span>
                          <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-ink-muted">{where}</span>
                          <span className="text-ink-2">{what}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          cat && (
            <div>
              <p className="mb-2 text-xs text-ink-muted">
                <span className="font-semibold" style={{ color: cat.color }}>
                  {cat.label}
                </span>{' '}
                · {cat.blurb}
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {cat.tools.map((t) => (
                  <ToolCard key={t.name} t={t} color={cat.color} />
                ))}
              </div>
            </div>
          )
        )}
      </div>
    </Modal>
  )
}
