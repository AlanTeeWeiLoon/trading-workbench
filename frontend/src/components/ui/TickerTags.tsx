import type { TickerTags as Tags } from '../../hooks/useTickerTags'

const StarIcon = () => (
  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden>
    <path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
  </svg>
)

const BellIcon = () => (
  <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden>
    <path d="M12 22a2 2 0 0 0 1.99-1.75h-3.98A2 2 0 0 0 12 22Zm6.29-6.29L17 14.4V11a5 5 0 0 0-4-4.9V5.5a1 1 0 0 0-2 0v.6A5 5 0 0 0 7 11v3.4l-1.29 1.31A1 1 0 0 0 6.42 17.4h11.16a1 1 0 0 0 .71-1.69Z" />
  </svg>
)

// A ruled line with its two end handles — the drawing-tool glyph, and distinct
// in silhouette from the star and the bell at 12px.
const DrawIcon = () => (
  <svg viewBox="0 0 24 24" className="h-3 w-3" aria-hidden>
    <line x1="4" y1="18" x2="20" y2="7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <circle cx="4" cy="18" r="3" fill="currentColor" />
    <circle cx="20" cy="7" r="3" fill="currentColor" />
  </svg>
)

/** Small monochrome glyphs flagging a ticker you already track: in a watchlist
 *  (star) and/or with a moomoo price alert (bell). Renders nothing when there
 *  is nothing to show. `showWatch` / `showAlert` suppress the redundant glyph
 *  (the Watchlist page hides the star, the Alerts page hides the bell). */
export function TickerTags({
  tags,
  showWatch = true,
  showAlert = true,
  showDraw = true,
}: {
  tags: Tags
  showWatch?: boolean
  showAlert?: boolean
  showDraw?: boolean
}) {
  const watch = showWatch && tags.watchlists.length > 0
  const alert = showAlert && tags.hasAlert
  const drawn = showDraw && tags.drawings > 0
  if (!watch && !alert && !drawn) return null
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 align-middle text-ink-muted">
      {watch && (
        <span title={`In watchlist: ${tags.watchlists.join(', ')}`} className="text-brand/70">
          <StarIcon />
        </span>
      )}
      {alert && (
        <span title="Price alert set in the moomoo app">
          <BellIcon />
        </span>
      )}
      {drawn && (
        <span
          title={`${tags.drawings} level${tags.drawings > 1 ? 's' : ''} / trend line${
            tags.drawings > 1 ? 's' : ''
          } you drew on this chart`}
          className="text-[#a78bfa]/80"
        >
          <DrawIcon />
        </span>
      )}
    </span>
  )
}

/** TickerTags in a fixed-width, right-justified gutter so the ticker symbols
 *  in a table stay left-aligned whether or not a row carries icons — the
 *  data-table convention for a favorite/alert marker (its own aligned slot).
 *
 *  For a TABLE ROW only. Don't lead a phone card with it: the gutter indents
 *  the symbol by 40px, and anything on the line beneath (a company name, say)
 *  starts at 0 and reads as misaligned — the gutter only works when every
 *  line in the column shares it. On a card, put plain `TickerTags` AFTER the
 *  symbol instead, so symbol and name both start at the same edge. */
export function TickerTagGutter({
  tags,
  showWatch = true,
  showAlert = true,
  showDraw = true,
}: {
  tags: Tags
  showWatch?: boolean
  showAlert?: boolean
  showDraw?: boolean
}) {
  // w-10 fits all three glyphs; the gutter is fixed-width precisely so symbols
  // stay aligned whether a row carries none of them or all of them.
  return (
    <span className="flex w-10 shrink-0 items-center justify-end">
      <TickerTags tags={tags} showWatch={showWatch} showAlert={showAlert} showDraw={showDraw} />
    </span>
  )
}
