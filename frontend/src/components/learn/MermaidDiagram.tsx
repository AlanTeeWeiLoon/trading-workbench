import { useEffect, useRef, useState } from 'react'

// Mermaid is heavy (~500KB), so it's loaded on demand — this dynamic import
// puts it in its own chunk that only downloads when a lesson actually renders a
// diagram, keeping it out of the main bundle.
let mermaidPromise: Promise<typeof import('mermaid')> | null = null
const loadMermaid = () => (mermaidPromise ??= import('mermaid'))

let seq = 0

/** Renders a Mermaid diagram (flowchart / mind-map / sequence) into an SVG,
 *  themed for the app's dark surface. Falls back to the raw source in a code
 *  block if the diagram fails to parse, so a bad diagram never blanks the page. */
export function MermaidDiagram({ chart }: { chart: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let alive = true
    setError(false)
    loadMermaid()
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict', // no script/click handlers from the text
          theme: 'base',
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          // Render labels as SVG <text>, not HTML in a <foreignObject>: the
          // latter is invisible to html2canvas, so the PDF export would drop
          // every node's text. SVG text rasterises correctly.
          htmlLabels: false,
          flowchart: { htmlLabels: false, useMaxWidth: true },
          themeVariables: {
            background: 'transparent',
            primaryColor: '#20302e',
            primaryBorderColor: '#46b3a3',
            primaryTextColor: '#e8e8e0',
            secondaryColor: '#242423',
            secondaryBorderColor: '#383835',
            secondaryTextColor: '#c3c2b7',
            tertiaryColor: '#1a1a19',
            tertiaryBorderColor: '#2c2c2a',
            lineColor: '#6a6a63',
            textColor: '#c3c2b7',
            fontSize: '14px',
          },
        })
        const { svg } = await mermaid.render(`mmd-${++seq}`, chart.trim())
        if (alive && hostRef.current) hostRef.current.innerHTML = svg
      })
      .catch(() => alive && setError(true))
    return () => {
      alive = false
    }
  }, [chart])

  if (error) {
    return (
      <pre className="overflow-x-auto rounded-lg border border-hairline bg-page p-3 text-xs text-ink-muted">
        {chart}
      </pre>
    )
  }
  return (
    <div
      ref={hostRef}
      className="mermaid-host flex justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full"
    />
  )
}
