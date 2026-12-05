// A word that opens its Financial Terms entry — in the slide-out drawer
// (TermDrawer catches any '#/learn/terms/…' link outside Learn), so reading it
// never leaves the page. Dotted underline = "tap to learn what this means".
import type { ReactNode } from 'react'

export function TermLink({ term, children, className = '' }: { term: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={`#/learn/terms/${term}`}
      title="What does this mean? Opens the Financial Terms guide"
      className={`cursor-help underline decoration-dotted decoration-from-font underline-offset-[3px] hover:text-ink ${className}`}
    >
      {children}
    </a>
  )
}
