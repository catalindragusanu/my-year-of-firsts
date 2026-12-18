/*
  The freeform collage (D6). Each tile has a place: left and top in percent of the board,
  width in percent and a small tilt. Tiles stay in goal order in the page and in exports,
  so reading order never depends on where a tile was dropped. Places are clamped so a
  tile, tilt included, never leaves the board or an exported image.
*/
import type { CollagePlace } from './model'
import type { Rect } from './layout'

/** Tile height as a share of its width (the 4:3 photo plus its caption). */
export const ASPECT = .9

const TILTS = [-4, 3, -2, 5, -3, 2]
/** A tidy starting place for tile `index` of `count`: a loose, overlapping grid. */
export function defaultPlace(index: number, count: number): CollagePlace {
  const columns = count <= 2 ? count : count <= 4 ? 2 : 3
  const rows = Math.ceil(count / columns)
  // Sized so rows do not cover each other on the 16:10 board; tilts only touch the corners.
  const w = Math.min(44, 92 / columns, 92 / rows / (ASPECT * 1.6))
  const h = w * ASPECT * 1.6
  const col = index % columns, row = Math.floor(index / columns)
  const x = columns === 1 ? (100 - w) / 2 : 4 + col * (92 - w) / (columns - 1)
  const y = rows === 1 ? (100 - h) / 2 : 4 + row * (92 - h) / (rows - 1)
  return clampPlace({ x, y, w, r: TILTS[index % TILTS.length] })
}

export const placeOf = (place: CollagePlace | null, index: number, count: number) => place ?? defaultPlace(index, count)

/** Keeps a tile on the board: the tilted outline stays inside, with a small margin. */
export function clampPlace(p: CollagePlace, boardRatio = 16 / 10): CollagePlace {
  // Never taller than the board, whatever its shape.
  const w = Math.min(70, 92 / (ASPECT * boardRatio), Math.max(18, p.w)), r = Math.min(12, Math.max(-12, p.r))
  // Height in percent of the board's height, for a board `boardRatio` wide per unit high.
  const h = w * ASPECT * boardRatio
  const rad = Math.abs(r) * Math.PI / 180
  const spreadX = (w * Math.cos(rad) + h / boardRatio * Math.sin(rad) - w) / 2
  const spreadY = (h * Math.cos(rad) + w * boardRatio * Math.sin(rad) - h) / 2
  const x = Math.min(100 - w - spreadX, Math.max(spreadX, p.x))
  const y = Math.min(Math.max(spreadY, 100 - h - spreadY), Math.max(spreadY, p.y))
  return { x: round(x), y: round(y), w: round(w), r: round(r) }
}
const round = (v: number) => Math.round(v * 10) / 10

/** A place moved by `dx`, `dy` percent, or resized by `dw`, then kept on the board. */
export function movePlace(p: CollagePlace, dx: number, dy: number, dw = 0, boardRatio?: number): CollagePlace {
  return clampPlace({ ...p, x: p.x + dx, y: p.y + dy, w: p.w + dw }, boardRatio)
}

/**
 * Export rectangles for the collage inside `area`: the same relative places, each kept
 * fully inside the area once tilted, so nothing is clipped.
 */
export function collageRects(places: CollagePlace[], area: Rect): (Rect & { r: number })[] {
  const ratio = area.w / area.h
  return places.map(raw => {
    const p = clampPlace(raw, ratio)
    const w = area.w * p.w / 100, h = w * ASPECT
    return { x: area.x + area.w * p.x / 100, y: area.y + area.h * p.y / 100, w, h, r: p.r }
  })
}
