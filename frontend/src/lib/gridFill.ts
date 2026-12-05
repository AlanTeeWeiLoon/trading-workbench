// Close the holes a section's widget grid leaves.
//
// Widgets come in three widths (Small / Medium / Wide) and Small "tall" ones
// span two rows, so most combinations leave a hole somewhere — a blank cell
// beside the last widget of a row, or under a short one next to a tall one.
// Rather than hand-arranging every layout, we replay the browser's own
// placement and stretch the widget beside each hole to cover it:
//   - xl (6 columns, `grid-auto-flow: dense`): a widget with free cells to its
//     RIGHT on all its rows widens into them; one with free cells BELOW (a short
//     widget next to a tall one) grows a row taller.
//   - md (2 columns, normal flow): a single-column widget left alone on its row
//     (the next one is Wide, or it's the last) widens to the full row.
// Widening into cells no later widget used never moves any later widget —
// each one's earliest fit is unchanged — so the replay stays true to what the
// browser draws.

export type FillItem = { w: number; h: number; md: 1 | 2 }
export type Fill = { xl?: number; xlRows?: number; md?: 2 }

export function fillGaps(items: FillItem[]): Fill[] {
  const out: Fill[] = items.map(() => ({}))

  // ---- xl: replay dense placement on a 6-column grid
  const COLS = 6
  const grid: number[][] = [] // grid[row][col] = item index, or -1
  const row = (r: number) => (grid[r] ??= Array(COLS).fill(-1))
  const pos: { r: number; c: number }[] = []
  items.forEach((it, i) => {
    const w = Math.min(it.w, COLS)
    for (let r = 0; ; r++) {
      let placed = false
      for (let c = 0; c + w <= COLS; c++) {
        let fits = true
        for (let dr = 0; dr < it.h && fits; dr++) for (let dc = 0; dc < w && fits; dc++) if (row(r + dr)[c + dc] !== -1) fits = false
        if (fits) {
          for (let dr = 0; dr < it.h; dr++) for (let dc = 0; dc < w; dc++) row(r + dr)[c + dc] = i
          pos[i] = { r, c }
          placed = true
          break
        }
      }
      if (placed) break
    }
  })
  const rows = grid.length
  // widen into free cells on the right
  items.forEach((it, i) => {
    const { r, c } = pos[i]
    let w = Math.min(it.w, COLS)
    while (c + w < COLS) {
      let free = true
      for (let dr = 0; dr < it.h; dr++) if (row(r + dr)[c + w] !== -1) free = false
      if (!free) break
      for (let dr = 0; dr < it.h; dr++) row(r + dr)[c + w] = i
      w++
    }
    if (w !== it.w) out[i].xl = w
  })
  // grow down into free cells below (only inside the section's existing rows)
  items.forEach((it, i) => {
    const { r, c } = pos[i]
    const w = out[i].xl ?? Math.min(it.w, COLS)
    let h = it.h
    while (r + h < rows) {
      let free = true
      for (let dc = 0; dc < w; dc++) if (row(r + h)[c + dc] !== -1) free = false
      if (!free) break
      for (let dc = 0; dc < w; dc++) row(r + h)[c + dc] = i
      h++
    }
    if (h !== it.h) out[i].xlRows = h
  })

  // ---- md: 2 columns, normal (sparse) flow
  let col = 0
  let last = -1
  items.forEach((it, i) => {
    if (it.md === 2) {
      if (col === 1 && last >= 0) out[last].md = 2 // the lone one before a Wide widget
      col = 0
      last = -1
      return
    }
    if (col === 0) {
      col = 1
      last = i
    } else {
      col = 0
      last = -1
    }
  })
  if (col === 1 && last >= 0) out[last].md = 2 // alone on the final row
  return out
}
