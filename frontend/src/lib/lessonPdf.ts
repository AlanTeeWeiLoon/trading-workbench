// Turn a rendered lesson into a PDF using the browser's OWN print engine.
//
// The old approach rasterised the DOM with html2canvas and sliced the bitmap
// into A4 pages — i.e. a screenshot. That made text fuzzy, JPEG-blurred the dark
// background, clipped the left/right edges, and split lines across page seams.
//
// Instead we clone the lesson into a hidden, self-contained <iframe> that carries
// the app's own stylesheets, then call the frame's print(). The browser lays the
// content out as real pages: text stays selectable VECTOR text, Recharts and
// Mermaid stay SVG, images stay images, and `break-inside: avoid` keeps a card
// from being cut in half. The user picks "Save as PDF" in the print dialog.
//
// `print-color-adjust: exact` forces the dark theme's backgrounds/fills to render
// in the saved PDF (browsers drop background colours from print by default), so
// the file looks exactly like the app — just crisp and vector.

const FALLBACK_BG = '#0d0d0d' // app page colour, if the computed value is unavailable

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function printCss(bg: string): string {
  return `
  *, *::before, *::after { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: ${bg}; }
  /* Own side gutter so cards/borders/number-badges never touch (or clip past)
     the page edge, independent of the print dialog's @page margin setting. */
  .pdf-root { padding: 0 8mm; max-width: 100%; overflow-x: hidden; }
  /* charts/diagrams: never wider than the page; keep aspect when a viewBox exists */
  img, canvas { max-width: 100% !important; height: auto; }
  svg { max-width: 100% !important; }
  svg[viewBox] { height: auto; }
  /* Mermaid: keep the diagram at its NATURAL size (as on screen). It ships with
     width="100%", so the generic rule above stretched it to full page width —
     which blew a tall top-down flowchart up to several pages and mis-clipped its
     nodes (an empty black box). width:auto + centring restores the on-screen look. */
  .mermaid-host { text-align: center; }
  .mermaid-host svg { width: auto !important; max-width: 100% !important; height: auto !important; margin: 0 auto; }
  @media print {
    @page { size: A4; margin: 12mm 10mm; }
    html, body { width: 100%; }
    .pdf-root { padding: 0 6mm; }
    .mermaid-host svg { max-height: 235mm; }
    /* keep a card / quote / list row / figure / table / chart whole across pages */
    .pdf-root [class*="rounded-xl"],
    .pdf-root [class*="rounded-lg"],
    .pdf-root blockquote,
    .pdf-root figure,
    .pdf-root table,
    .pdf-root li,
    .pdf-root .recharts-wrapper { break-inside: avoid; }
    /* don't strand a heading at the bottom of a page */
    .pdf-root h1, .pdf-root h2, .pdf-root h3, .pdf-root h4 { break-after: avoid; }
  }
  `
}

/** Open the lesson in a hidden print frame and trigger the browser's print
 *  dialog (where the user chooses "Save as PDF"). Resolves once print() has been
 *  called; the frame cleans itself up after the dialog closes. */
export async function printLesson(el: HTMLElement, title: string): Promise<void> {
  // Carry over the app's stylesheets (Tailwind tokens, @font-face, theme) so the
  // clone looks identical without any external fetch.
  const head = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((n) => n.outerHTML)
    .join('\n')
  const rootClass = document.documentElement.className
  const bodyClass = document.body.className
  const bg = getComputedStyle(document.body).backgroundColor || FALLBACK_BG

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '0',
    height: '0',
    border: '0',
    visibility: 'hidden',
  })
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    throw new Error('Could not open a print frame.')
  }

  doc.open()
  doc.write(
    `<!doctype html><html class="${esc(rootClass)}"><head><meta charset="utf-8">` +
      `<title>${esc(title)}</title>${head}<style>${printCss(bg)}</style></head>` +
      `<body class="${esc(bodyClass)}"><main class="pdf-root">${el.outerHTML}</main></body></html>`,
  )
  doc.close()

  // Wait for fonts and images so nothing prints half-loaded.
  await new Promise((r) => setTimeout(r, 60))
  try {
    await (doc as Document & { fonts?: FontFaceSet }).fonts?.ready
  } catch {
    /* fonts.ready unsupported — proceed */
  }
  await Promise.all(
    Array.from(doc.images).map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.onload = img.onerror = () => res()
          }),
    ),
  )

  const cleanup = () => setTimeout(() => iframe.remove(), 500)
  win.addEventListener('afterprint', cleanup, { once: true })
  setTimeout(cleanup, 120_000) // safety net if afterprint never fires

  win.focus()
  win.print()
}
