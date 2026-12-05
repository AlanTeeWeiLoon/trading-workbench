import type { MouseEventHandler, ReactNode } from 'react'

/* The app's one "go somewhere" control: a soft brand pill with an arrow that
 * nudges toward where it goes on hover. Use it for every redirection — "All
 * themes", "Open in Signals", "Order History", a next / previous page, an
 * outside site — instead of underlined "Text →" links, so a way out looks the
 * same on every page. Plain actions (Save, Cancel, toggles) stay buttons.
 *
 *   <GoLink href="#/themes">All Themes</GoLink>
 *   <GoLink onClick={open}>Open Daily Review</GoLink>
 *   <GoLink href={url} external>Watch on YouTube</GoLink>
 *   <GoLink href={prevHref} back>P/E Ratio</GoLink>
 */

type Dir = 'next' | 'back' | 'external'

function Arrow({ dir }: { dir: Dir }) {
  const move =
    dir === 'back'
      ? 'group-hover:-translate-x-0.5'
      : dir === 'external'
        ? 'group-hover:translate-x-px group-hover:-translate-y-px'
        : 'group-hover:translate-x-0.5'
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden
      className={`shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none ${move}`}
    >
      {dir === 'external' ? (
        <path d="M4 8l4.5-4.5M5 3.5h3.5V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : dir === 'back' ? (
        <path d="M9.5 6h-7M5.5 3L2.5 6l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M2.5 6h7M6.5 3l3 3-3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  )
}

const SIZE = {
  sm: 'gap-1 px-2.5 py-0.5 text-[11.5px]',
  md: 'gap-1.5 px-3 py-1 text-[12.5px]',
  lg: 'gap-1.5 px-4 py-1.5 text-[13px]',
}

export function GoLink({
  href,
  onClick,
  children,
  external = false,
  back = false,
  size = 'sm',
  title,
  className = '',
  target,
  rel,
}: {
  href?: string
  onClick?: MouseEventHandler<HTMLElement>
  children: ReactNode
  /** opens another site in a new tab (↗ arrow) */
  external?: boolean
  /** a previous / back step (arrow on the left, pointing left) */
  back?: boolean
  size?: keyof typeof SIZE
  title?: string
  className?: string
  target?: string
  rel?: string
}) {
  const dir: Dir = external ? 'external' : back ? 'back' : 'next'
  const cls = `group inline-flex max-w-full shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full border border-brand/30 bg-brand/[0.07] align-middle font-semibold text-brand no-underline transition-colors duration-200 hover:border-brand/60 hover:bg-brand/15 focus-visible:border-brand focus-visible:outline-none ${SIZE[size]} ${className}`
  const body = (
    <>
      {back && <Arrow dir="back" />}
      <span className="min-w-0 truncate">{children}</span>
      {!back && <Arrow dir={dir} />}
    </>
  )
  if (href != null) {
    return (
      <a
        href={href}
        onClick={onClick}
        title={title}
        className={cls}
        {...(external || target ? { target: target ?? '_blank', rel: rel ?? 'noreferrer' } : {})}
      >
        {body}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} title={title} className={cls}>
      {body}
    </button>
  )
}
