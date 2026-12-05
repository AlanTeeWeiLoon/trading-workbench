// Pre-market / after-hours price badge, driven by the US extended-hours blocks
// the moomoo snapshot already returns (see backend Quote.pre_*/after_*). Shown
// beside the regular last price wherever a quote appears — the stock page, the
// heat tiles and the watchlist. The badge only renders when there IS extended
// data for the session the US market is currently in, so it silently disappears
// during regular hours and for non-US listings.
import { money } from '../../lib/format'
import type { Quote } from '../../types'
import { InfoTip } from './Tooltip'

export interface ExtendedHours {
  session: 'pre' | 'after'
  label: string // 'Pre-mkt' | 'After-hrs'
  full: string // 'Pre-market' | 'After-hours'
  icon: string // 🌅 | 🌙
  price: number
  changePct: number | null
  changeVal: number | null
  up: boolean
}

/** Which US session it is right now, in Eastern time (DST handled by Intl).
 *  Windows: pre 04:00–09:30, regular 09:30–16:00, after 16:00–20:00. */
function etSession(now = new Date()): 'pre' | 'regular' | 'after' | 'closed' {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const wd = get('weekday')
  if (wd === 'Sat' || wd === 'Sun') return 'closed'
  let hh = parseInt(get('hour'), 10)
  if (hh === 24) hh = 0 // some engines render midnight as 24:00
  const m = hh * 60 + parseInt(get('minute'), 10)
  if (m >= 240 && m < 570) return 'pre'
  if (m >= 570 && m < 960) return 'regular'
  if (m >= 960 && m < 1200) return 'after'
  return 'closed'
}

const mk = (
  session: 'pre' | 'after',
  price: number,
  changePct: number | null,
  changeVal: number | null,
): ExtendedHours => ({
  session,
  label: session === 'pre' ? 'Pre-mkt' : 'After-hrs',
  full: session === 'pre' ? 'Pre-market' : 'After-hours',
  icon: session === 'pre' ? '🌅' : '🌙',
  price,
  changePct,
  changeVal,
  up: (changePct ?? changeVal ?? 0) >= 0,
})

/** The extended-hours quote worth showing right now, or null. During pre/after
 *  sessions it's that session's print; during regular hours nothing (the live
 *  price is the regular one); overnight / weekends it's the freshest print —
 *  after-hours first, then pre. */
export function pickExtendedHours(q: Quote): ExtendedHours | null {
  const pre = q.pre_price != null ? mk('pre', q.pre_price, q.pre_change_pct, q.pre_change_val) : null
  const after =
    q.after_price != null ? mk('after', q.after_price, q.after_change_pct, q.after_change_val) : null
  switch (etSession()) {
    case 'pre':
      return pre
    case 'after':
      return after
    case 'regular':
      return null
    default: // closed
      return after ?? pre
  }
}

const sign = (v: number) => (v > 0 ? '+' : '')
const pctText = (p: number | null) => (p == null ? '' : `${sign(p)}${p.toFixed(2)}%`)

/** One-line human sentence for the title/tooltip. */
export function extendedHoursDetail(ext: ExtendedHours): string {
  const chg = ext.changePct != null ? ` (${pctText(ext.changePct)}` : ''
  const val = ext.changeVal != null ? `, ${sign(ext.changeVal)}${money(ext.changeVal)}` : ''
  const close = ext.changePct != null || ext.changeVal != null ? ' vs last close)' : ''
  return `${ext.full}: ${money(ext.price)}${chg}${val}${close}`
}

/**
 * Pre-market / after-hours badge beside a regular price.
 *  • `md`   — stock-page header (icon + label + price + % + info tip)
 *  • `sm`   — watchlist row under "Last" (icon + label + %)
 *  • `mini` — heat tile (icon + %, full detail on hover)
 */
export function ExtendedHoursBadge({
  quote,
  size = 'md',
  className = '',
}: {
  quote: Quote
  size?: 'md' | 'sm' | 'mini'
  className?: string
}) {
  const ext = pickExtendedHours(quote)
  if (!ext) return null
  const tone = ext.up ? 'text-up' : 'text-down'
  const arrow = ext.changePct == null ? '' : ext.up ? '▲' : '▼'
  const detail = extendedHoursDetail(ext)

  if (size === 'mini') {
    return (
      <span
        title={detail}
        className={`inline-flex items-center gap-1 text-[10px] leading-none ${className}`}
      >
        <span className="uppercase tracking-wide text-ink-muted">
          {ext.session === 'pre' ? 'Pre' : 'Aft'}
        </span>
        <span className={`tabular-nums ${tone}`}>{pctText(ext.changePct) || money(ext.price)}</span>
      </span>
    )
  }

  if (size === 'sm') {
    return (
      <span
        title={detail}
        className={`inline-flex items-center gap-1 text-[10px] font-medium leading-none ${className}`}
      >
        <span className="uppercase tracking-wide text-ink-muted">{ext.label}</span>
        <span className={`tabular-nums ${tone}`}>{pctText(ext.changePct) || money(ext.price)}</span>
      </span>
    )
  }

  // md
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-page/50 px-2.5 py-1 align-middle ${className}`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        {ext.label}
      </span>
      <span className="text-sm font-semibold tabular-nums text-ink">{money(ext.price)}</span>
      {ext.changePct != null && (
        <span className={`text-xs font-semibold tabular-nums ${tone}`}>
          {arrow} {pctText(ext.changePct)}
        </span>
      )}
      <InfoTip
        content={`${detail}. Extended-hours trading happens before the open (4:00–9:30 ET) and after the close (4:00–8:00 PM ET); the % is measured against the regular-session close.`}
      />
    </span>
  )
}
