import { ExpandIcon } from './Disclosure'
/** Shimmering placeholder shapes shown while a panel's first fetch is in flight. */
export function SkeletonBar({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />
}

export function SkeletonRows({ cols, rows = 5 }: { cols: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i} className="border-t border-hairline">
          {Array.from({ length: cols }).map((_, j) => (
            <td key={j} className="px-3 py-3">
              <SkeletonBar className={`h-3 ${j === 0 ? 'w-24' : 'ml-auto w-12'}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** Section-header toggle: chevron + title, used by every collapsible panel. */
export function SectionToggle({
  open,
  onToggle,
  children,
}: {
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="group flex items-center gap-2 text-sm font-semibold text-ink-2 hover:text-ink"
      title={open ? 'Collapse' : 'Expand'}
    >
      {children}
      <ExpandIcon open={open} size="sm" className="ml-auto" />
    </button>
  )
}
