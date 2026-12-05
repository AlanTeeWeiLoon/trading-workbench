import { stockHref } from '../../hooks/useHashRoute'
import { indexInfo, withMarket } from '../../lib/format'
import { openStockPeek } from '../../lib/stockPeek'
import type { Account } from '../../types'

// A ticker link with two behaviors, chosen the same way browsers already let
// users choose them on any link (no bespoke UI to learn):
//   - Behavior B (default, desktop only): a plain left-click opens the stock in the "Quick
//     view" side panel — you keep reading right where you were, no scroll
//     position lost.
//   - Behavior A (redirect): Ctrl/Cmd/Shift+click, middle-click, or "open in
//     new tab" navigates to the full stock page, because this renders a REAL
//     <a href>. The Quick view panel also has an explicit "Open full page ↗"
//     button for anyone who'd rather click than hold a modifier key.
// Drop this in anywhere a ticker is currently a plain <a href={stockHref(...)}>
// — same visuals, same href, just smarter about what a plain click does.
export function TickerLink({
  code,
  account,
  className,
  title,
  children,
}: {
  code: string
  account: Account
  className?: string
  title?: string
  children: React.ReactNode
}) {
  const full = withMarket(code)
  const ix = indexInfo(code)
  return (
    <a
      href={stockHref(full, account)}
      // no default title: TitleTooltips gives every stock link the same tip
      // (data-peek adds the preview hint), so the hover reads the same app-wide
      title={title ?? (ix ? `${ix.name} index - opens ${ix.etf}, the ETF that tracks it (moomoo has no index chart)` : undefined)}
      data-peek=""
      className={`ticker-link ${className ?? ''}`}
      onClick={(e) => {
        // Only intercept the plain, unmodified left click. Everything else
        // (modifier keys, middle-click, right-click "open in new tab") is a
        // real anchor and the browser already does the right thing with it.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        // The mobile layout (below lg, where the tab bar shows) has no room for
        // a side panel: a plain tap just goes to the full stock page.
        if (!window.matchMedia('(min-width: 1024px)').matches) return
        e.preventDefault()
        openStockPeek(full, account)
      }}
    >
      {children}
    </a>
  )
}
