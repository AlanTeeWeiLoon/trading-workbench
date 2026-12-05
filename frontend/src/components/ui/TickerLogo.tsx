import { useState } from 'react'

/** Deterministic hue from the symbol, for the monogram fallback tile. */
function hueFor(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

/** A company logo tile for a ticker. Loads the (keyless) Parqet logo on a white
 *  "coin" so even dark logos stay visible; on a 404 / load error it falls back
 *  to a coloured letter monogram, so it never renders broken. */
export function TickerLogo({
  symbol,
  size = 24,
  rounded = 'rounded-md',
  className = '',
}: {
  symbol: string
  size?: number
  rounded?: string
  className?: string
}) {
  const sym = (symbol.split('.').pop() ?? symbol).toUpperCase()
  const [failed, setFailed] = useState(false)
  const dim = { width: size, height: size }

  if (failed) {
    return (
      <span
        style={{ ...dim, backgroundColor: `hsl(${hueFor(sym)} 45% 42%)`, fontSize: size * 0.36 }}
        className={`inline-flex shrink-0 items-center justify-center font-bold leading-none text-white ${rounded} ${className}`}
      >
        {sym.slice(0, 2)}
      </span>
    )
  }
  return (
    <span
      style={dim}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-hairline bg-white ${rounded} ${className}`}
    >
      <img
        src={`https://assets.parqet.com/logos/symbol/${sym}`}
        alt={sym}
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-contain p-0.5"
      />
    </span>
  )
}
