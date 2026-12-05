import type { ScanBar } from '../types'

// Phase-2 image path: reconstruct candlesticks from an EXTERNAL chart screenshot
// with classical computer vision (no ML / no external API), so the SAME rule-
// exact detector can run on a pasted image. Works best on clean green/red
// candlestick charts (dark or light) without heavy indicator overlays — it's a
// best-effort read of the pixels, unlike the exact data path from our own charts.
//
// Approach: classify each pixel as up (green) / down (red) / other; find columns
// that hold a vertical RUN of candle colour; group adjacent coloured columns into
// candles; per candle read the WICK extent (any coloured row) and the BODY extent
// (rows coloured across most of the candle's width); map pixel-y to a price proxy
// (price = imageHeight − y). Pattern geometry is all ratios/relationships, so a
// linear pixel→price proxy preserves engulfings, shadows, gaps, etc.

export interface CandleGeom {
  x0: number // left pixel of the candle body/wick group
  x1: number // right pixel
  xc: number // centre x
  wickTopY: number
  wickBotY: number
  bodyTopY: number
  bodyBotY: number
  up: boolean
}

export interface ExtractedChart {
  bars: ScanBar[]
  geom: CandleGeom[]
  width: number
  height: number
}

const isUp = (r: number, g: number, b: number) => g > r + 18 && g > b + 8 && g > 60
const isDown = (r: number, g: number, b: number) => r > g + 18 && r > b + 8 && r > 60

/** Reconstruct candles from a chart image. Returns null when too few candles are
 *  found (not a candlestick chart, unusual colours, or too noisy). */
export function extractCandlesFromImage(img: HTMLImageElement): ExtractedChart | null {
  const W = img.naturalWidth
  const H = img.naturalHeight
  if (!W || !H) return null
  // Cap the working resolution so a huge screenshot doesn't blow memory/time;
  // scale the geometry back up to the natural size for the overlay.
  const scale = Math.min(1, 1600 / Math.max(W, H))
  const w = Math.max(1, Math.round(W * scale))
  const h = Math.max(1, Math.round(H * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data

  // Per-pixel mask: 1 = up colour, -1 = down colour, 0 = other.
  const mask = new Int8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      const a = data[p + 3]
      if (a < 128) continue
      const r = data[p]
      const g = data[p + 1]
      const bl = data[p + 2]
      mask[y * w + x] = isUp(r, g, bl) ? 1 : isDown(r, g, bl) ? -1 : 0
    }
  }

  // A column belongs to a candle when it holds a vertical contiguous run of
  // candle colour (a wick/body) — this rejects horizontal MA/level lines and
  // gridlines, which never stack that many same-colour pixels in one column.
  const RUN = Math.max(3, Math.round(h * 0.006))
  const colFam = new Int8Array(w) // 1 up-dominant, -1 down-dominant, 0 none
  for (let x = 0; x < w; x++) {
    let bestU = 0
    let curU = 0
    let bestD = 0
    let curD = 0
    for (let y = 0; y < h; y++) {
      const m = mask[y * w + x]
      curU = m === 1 ? curU + 1 : 0
      curD = m === -1 ? curD + 1 : 0
      if (curU > bestU) bestU = curU
      if (curD > bestD) bestD = curD
    }
    if (bestU >= RUN && bestU >= bestD) colFam[x] = 1
    else if (bestD >= RUN && bestD > bestU) colFam[x] = -1
  }

  // Group consecutive coloured columns (tolerating a 1px gap) into candles.
  const groups: { x0: number; x1: number }[] = []
  let gx0 = -1
  let gap = 0
  for (let x = 0; x < w; x++) {
    if (colFam[x] !== 0) {
      if (gx0 < 0) gx0 = x
      gap = 0
    } else if (gx0 >= 0) {
      gap++
      if (gap > 1) {
        groups.push({ x0: gx0, x1: x - gap })
        gx0 = -1
      }
    }
  }
  if (gx0 >= 0) groups.push({ x0: gx0, x1: w - 1 })

  const geom: CandleGeom[] = []
  const bars: ScanBar[] = []
  const up = 1 / scale // pixel scale-up factor back to natural size
  let i = 0
  for (const grp of groups) {
    const gw = grp.x1 - grp.x0 + 1
    if (gw < 2) continue
    let u = 0
    let d = 0
    for (let x = grp.x0; x <= grp.x1; x++) {
      if (colFam[x] === 1) u++
      else if (colFam[x] === -1) d++
    }
    const fam = u >= d ? 1 : -1
    const bodyMin = Math.max(2, Math.ceil(gw * 0.6))
    let wickTop = -1
    let wickBot = -1
    let bodyTop = -1
    let bodyBot = -1
    for (let y = 0; y < h; y++) {
      let cnt = 0
      for (let x = grp.x0; x <= grp.x1; x++) if (mask[y * w + x] === fam) cnt++
      if (cnt >= 1) {
        if (wickTop < 0) wickTop = y
        wickBot = y
      }
      if (cnt >= bodyMin) {
        if (bodyTop < 0) bodyTop = y
        bodyBot = y
      }
    }
    if (wickTop < 0) continue
    if (bodyTop < 0) {
      bodyTop = wickTop
      bodyBot = wickBot
    }
    // pixel-y → price proxy (higher on screen = higher price)
    const price = (y: number) => (h - y) * up
    const high = price(wickTop)
    const low = price(wickBot)
    const bodyHi = price(bodyTop)
    const bodyLo = price(bodyBot)
    const isUpC = fam === 1
    bars.push({
      date: String(i++),
      o: isUpC ? bodyLo : bodyHi,
      h: high,
      l: low,
      c: isUpC ? bodyHi : bodyLo,
    })
    geom.push({
      x0: grp.x0 * up,
      x1: grp.x1 * up,
      xc: ((grp.x0 + grp.x1) / 2) * up,
      wickTopY: wickTop * up,
      wickBotY: wickBot * up,
      bodyTopY: bodyTop * up,
      bodyBotY: bodyBot * up,
      up: isUpC,
    })
  }

  if (bars.length < 3) return null
  return { bars, geom, width: W, height: H }
}
