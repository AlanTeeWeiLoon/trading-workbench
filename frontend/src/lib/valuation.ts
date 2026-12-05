// Shared helpers for the course author's ValueSource fair-value data — used by the Fair
// Value page and every cross-reference chip (stock page, watchlist, source
// calls) so they always speak the same visual language.

/** ValueSource's five ratings, cheap → expensive, with display copy + a colour.
 *  Colours are a DIVERGING scale: green = undervalued (a value opportunity),
 *  grey = fairly valued, red = overvalued — the opposite polarity to price
 *  up/down on purpose (cheap is "good" here). */
export const BUCKET_META: Record<
  string,
  { label: string; short: string; tiny: string; color: string; order: number }
> = {
  // Five discrete, high-contrast steps — cheap = green, fair = a COOL slate
  // (never a muddy brown), rich = red. Kept saturated + well-separated so the
  // treemap reads as five clear bands rather than a smear of mid-tones.
  highlyUndervalued: { label: 'Highly Undervalued', short: 'Deep Value', tiny: 'Deep', color: '#15a34a', order: 0 },
  undervalued: { label: 'Undervalued', short: 'Undervalued', tiny: 'Under', color: '#63c76b', order: 1 },
  fairlyValued: { label: 'Fairly Valued', short: 'Fair', tiny: 'Fair', color: '#5b6b7b', order: 2 },
  overvalued: { label: 'Overvalued', short: 'Overvalued', tiny: 'Over', color: '#ef8a3c', order: 3 },
  highlyOvervalued: { label: 'Highly Overvalued', short: 'Rich', tiny: 'Rich', color: '#df3f3f', order: 4 },
}

/** Black or white text for legibility on a given hex fill (WCAG luminance). */
export function textOn(hex: string): string {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16) / 255
  const g = parseInt(h.slice(2, 4), 16) / 255
  const b = parseInt(h.slice(4, 6), 16) / 255
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  return L > 0.42 ? '#0a0a0a' : '#ffffff'
}

/** Moat rating → a distinct colour (wide = the strongest signal). */
export const MOAT_COLOR: Record<string, string> = {
  WIDE: '#12b886', // teal-green — a durable competitive advantage
  NARROW: '#f0a020', // amber — some edge
  NO_MOAT: '#7a7a86', // grey — none
}
export const moatColor = (m: string | null | undefined) => (m && MOAT_COLOR[m]) || '#7a7a86'

export const BUCKET_ORDER = [
  'highlyUndervalued',
  'undervalued',
  'fairlyValued',
  'overvalued',
  'highlyOvervalued',
]

/** Price vs fair value as a bucket. Same cut-offs as the backend's
 *  valuation_service._bucket_from_discount. */
export function bucketFromDiscount(dp: number): keyof typeof BUCKET_META {
  if (dp <= -30) return 'highlyUndervalued'
  if (dp <= -10) return 'undervalued'
  if (dp < 10) return 'fairlyValued'
  if (dp < 30) return 'overvalued'
  return 'highlyOvervalued'
}

export const bucketLabel = (b: string | null | undefined) =>
  (b && BUCKET_META[b]?.label) || '—'
export const bucketColor = (b: string | null | undefined) =>
  (b && BUCKET_META[b]?.color) || '#8a8a86'

export const MOAT_LABEL: Record<string, string> = {
  WIDE: 'Wide moat',
  NARROW: 'Narrow moat',
  NO_MOAT: 'No moat',
}
export const moatLabel = (m: string | null | undefined) => (m && MOAT_LABEL[m]) || '—'

function hex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** HSL (h in degrees, s/l in 0..1) → hex. */
function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * c)
  }
  return hex(f(0), f(8), f(4))
}

/** Finviz-style heatmap fill from a discount/premium %: a DARK neutral slate at
 *  "fair" (≈0), ramping to a **vivid** green the more undervalued (dp < 0) and a
 *  **vivid** red the more overvalued (dp > 0). Both lightness and saturation
 *  grow with magnitude, so a big discount pops and a small one stays muted —
 *  and, crucially, the scale never passes through a light-grey midpoint (that
 *  was the source of the old muddy browns). Clamps at ±40%. */
export function heatColor(dp: number | null | undefined): string {
  if (dp == null) return '#2b2f36'
  if (Math.abs(dp) < 1.5) return '#31363f' // ≈ fair value → dark neutral
  const t = Math.min(1, Math.abs(dp) / 40)
  const hue = dp < 0 ? 142 : 4 // green when cheap, red when rich
  const s = 0.6 + 0.35 * t // 0.60 → 0.95
  const l = 0.24 + 0.31 * t // 0.24 → 0.55
  return hslHex(hue, s, l)
}

/** Back-compat alias — same bright heatmap scale. */
export const discountFill = heatColor

/** Text colour for a discount number: green when undervalued, red when
 *  overvalued, muted near fair value. */
export function discountTextClass(dp: number | null | undefined): string {
  if (dp == null) return 'text-ink-muted'
  if (dp <= -10) return 'text-up'
  if (dp >= 10) return 'text-down'
  return 'text-ink-2'
}

/** '+3.2%' / '−12.4%' with a real minus sign; '—' when null. */
export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v == null) return '—'
  const s = v.toFixed(digits)
  return `${v > 0 ? '+' : ''}${s}%`.replace('-', '−')
}

/** '$1.2T' / '$340B' / '$4.5B' from a market cap in $millions. */
export function fmtMarketCap(m: number | null | undefined): string {
  if (m == null) return '—'
  if (m >= 1_000_000) return `$${(m / 1_000_000).toFixed(1)}T`
  if (m >= 1_000) return `$${(m / 1_000).toFixed(0)}B`
  return `$${m.toFixed(0)}M`
}

/** "Fair value as of 15 Oct 2026 (1 day old) · single-stock lookup" — the
 *  freshness line for a valuation's hover. */
export function asOfLine(v: { as_of?: string | null; imported_at?: string | null; source?: string | null }): string | null {
  const at = v.as_of || v.imported_at
  if (!at) return null
  const d = new Date(at.length <= 19 ? at.slice(0, 10) + 'T12:00:00' : at)
  if (Number.isNaN(d.getTime())) return null
  const days = Math.max(0, Math.floor((Date.now() - d.getTime()) / 86_400_000))
  const age = days === 0 ? 'today' : days === 1 ? '1 day old' : `${days} days old`
  const src = v.source === 'single' ? 'single-stock lookup' : 'weekly S&P 500 export'
  return `As of ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} (${age}) · ${src}`
}
