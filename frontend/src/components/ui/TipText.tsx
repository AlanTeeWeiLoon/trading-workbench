import { tipPoints, tipSpans, type TipSpan } from '../../lib/tipText'

function Spans({ spans }: { spans: TipSpan[] }) {
  return (
    <>
      {spans.map((s, i) =>
        s.style === 'bold' ? (
          <strong key={i}>{s.text}</strong>
        ) : s.style === 'italic' ? (
          <em key={i}>{s.text}</em>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  )
}

/** A tooltip string laid out for reading (lib/tipText): bullets, highlighted
 *  key terms, **bold** and *italic*. */
export function TipText({ text }: { text: string }) {
  const points = tipPoints(text)
  if (!points) return <Spans spans={tipSpans(text)} />
  return (
    <ul className="tip-list">
      {points.map((p, i) => (
        <li key={i}>
          {p.term && <strong className="tip-term">{p.term}: </strong>}
          <Spans spans={p.spans} />
        </li>
      ))}
    </ul>
  )
}
