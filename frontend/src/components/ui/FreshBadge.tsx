// "New" / "Hot" / "Updated" / "Live" labels — used app-wide to flag fresh
// records. Gradient pill with a little icon so it reads at a glance.
//
// Two placements share the look:
//  • <CornerBadge>  pins it to the card's top-left corner, overlapping the top
//    edge (like a sticker). Parent must be `relative` and NOT clip overflow.
//    It carries NO z-index and is inset from the left, so it slides UNDER the
//    sticky header on scroll (header is z-10) and never reaches the sidebar.
//  • <FreshBadge>   inline, for cards that clip their overflow (a carousel, a
//    ticket-stub) where a corner sticker would be cut off.

export type BadgeKind = 'new' | 'hot' | 'updated' | 'live'

function Spark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="h-2.5 w-2.5" aria-hidden>
      <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
    </svg>
  )
}
function Flame() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="h-2.5 w-2.5" aria-hidden>
      <path d="M13 2c.6 3-1.6 4.6-1.6 7a1.6 1.6 0 003 .8c1.4 1.4 2.7 3 2.7 5.7a5.1 5.1 0 01-10.2.3C6.6 10.5 11 8.2 13 2z" />
    </svg>
  )
}

const KIND: Record<BadgeKind, { label: string; icon: React.ReactNode; cls: string }> = {
  new: {
    label: 'New',
    icon: <Spark />,
    cls: 'bg-gradient-to-r from-[#7c3aed] to-[#a855f7] shadow-[0_2px_8px_rgba(124,58,237,0.45)]',
  },
  hot: {
    label: 'Hot',
    icon: <Flame />,
    cls: 'bg-gradient-to-r from-[#fb923c] to-[#f43f5e] shadow-[0_2px_8px_rgba(244,63,94,0.45)]',
  },
  updated: {
    label: 'Updated',
    icon: <Spark />,
    cls: 'bg-gradient-to-r from-[#d97706] to-[#f59e0b] shadow-[0_2px_8px_rgba(217,119,6,0.4)]',
  },
  live: {
    label: 'Live',
    icon: null,
    cls: 'bg-gradient-to-r from-[#15803d] to-[#22c55e] shadow-[0_2px_8px_rgba(22,163,74,0.4)]',
  },
}

export function FreshBadge({
  kind,
  className = '',
  title,
}: {
  kind: BadgeKind
  className?: string
  title?: string
}) {
  const k = KIND[kind]
  return (
    <span
      title={title}
      className={`pointer-events-none inline-flex shrink-0 select-none items-center gap-0.5 rounded-full px-2 py-[3px] text-[9px] font-extrabold uppercase leading-none tracking-[0.08em] text-white ring-1 ring-inset ring-white/25 ${k.cls} ${className}`}
    >
      {k.icon}
      {k.label}
    </span>
  )
}

/** Sticker in the card's top-left corner. Parent must be `relative`. */
export function CornerBadge({ kind, title }: { kind: BadgeKind; title?: string }) {
  return <FreshBadge kind={kind} title={title} className="absolute -top-2.5 left-3" />
}
