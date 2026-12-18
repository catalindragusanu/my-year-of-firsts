import { describe, expect, it } from 'vitest'
import { boardLayout, coverCrop, logicalSize, milestoneMetrics, paginate, presets, PREVIEW_LONGEST, previewScale, safeArea, type Rect } from '../../src/layout'

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('export presets', () => {
  it('offers the six screen sizes and the A3 and A2 posters at 150 dpi', () => {
    expect(presets.map(p => [p.width, p.height])).toEqual([
      [1080, 1920], [1080, 2340], [1920, 1080], [3840, 2160], [1080, 1350], [1080, 1080], [1754, 2480], [2480, 3508],
    ])
    expect(presets.filter(p => p.print).map(p => p.print)).toEqual(['A3', 'A2'])
  })

  it('draws 4K at the Full HD logical size, scaled by two', () => {
    expect(logicalSize(presets[3])).toEqual({ scale: 2, w: 1920, h: 1080 })
  })
})

describe.each(presets.map(p => [p.name, p] as const))('board layout · %s', (_, preset) => {
  const { w } = logicalSize(preset)
  const safe = safeArea(preset)

  it.each([1, 2, 3, 4, 5, 6])('fits %i goals inside the image and the safe area without overlap', count => {
    const { title, cells } = boardLayout(preset, count)
    expect(cells).toHaveLength(count)
    expect(title.y).toBeGreaterThanOrEqual(safe.y)
    for (const cell of cells) {
      expect(cell.x).toBeGreaterThanOrEqual(0)
      expect(cell.x + cell.w).toBeLessThanOrEqual(w + 0.001)
      expect(cell.y).toBeGreaterThanOrEqual(safe.y)
      expect(cell.y + cell.h).toBeLessThanOrEqual(safe.y + safe.h + 0.001)
      // Room for a photo plus a three-line caption.
      expect(cell.h).toBeGreaterThan(140)
      expect(cell.w).toBeGreaterThan(300)
    }
    for (let i = 0; i < cells.length; i++)
      for (let j = i + 1; j < cells.length; j++) expect(overlaps(cells[i], cells[j])).toBe(false)
    // The 2027 title block (138px numerals and the subtitle) must not sit under a photo.
    const titleBlock = { x: title.x, y: title.y, w: 380, h: 190 }
    for (const cell of cells) expect(overlaps(titleBlock, cell)).toBe(false)
  })

  it('gives an unpaired last goal the full row', () => {
    const { cells } = boardLayout(preset, 3)
    expect(cells[2].w).toBeGreaterThan(cells[0].w * 1.9)
    expect(cells[2].x).toBe(cells[0].x)
  })

  it('keeps editor order: left to right, then top to bottom', () => {
    const { cells } = boardLayout(preset, 4)
    expect(cells[0].x).toBeLessThan(cells[1].x)
    expect(cells[0].y).toBe(cells[1].y)
    expect(cells[2].y).toBeGreaterThan(cells[0].y)
  })

  it('returns no cells for an empty board', () => {
    expect(boardLayout(preset, 0).cells).toEqual([])
  })
})

describe('shared preview and download rules (RI02, RI06)', () => {
  it('crops the same part of a photo at preview and full size', () => {
    for (const [w, h, px, py] of [[880, 480, 50, 50], [720, 600, 10, 90], [1000, 300, 100, 0]]) {
      const full = coverCrop(4000, 3000, w, h, px, py)
      const small = coverCrop(4000, 3000, w * .37, h * .37, px, py)
      for (const key of ['x', 'y', 'w', 'h'] as const) expect(small[key]).toBeCloseTo(full[key], 6)
    }
  })
  it('keeps the crop inside the photo and honours the focal point', () => {
    const left = coverCrop(4000, 1000, 1000, 1000, 0, 50)
    const right = coverCrop(4000, 1000, 1000, 1000, 100, 50)
    expect(left).toEqual({ x: 0, y: 0, w: 1000, h: 1000 })
    expect(right).toEqual({ x: 3000, y: 0, w: 1000, h: 1000 })
    expect(coverCrop(4000, 1000, 1000, 1000, 250, -40)).toEqual(right)
  })
  it.each(presets.map(p => [p.name, p] as const))('previews %s smaller, never larger, than the download', (_, preset) => {
    const k = previewScale(preset)
    expect(k).toBeGreaterThan(0)
    expect(k).toBeLessThan(1)
    expect(Math.max(preset.width, preset.height) * k).toBeCloseTo(PREVIEW_LONGEST, 6)
  })
})

describe('milestone pages (RA01)', () => {
  const each = (pages: number[][]) => pages.flat()
  it('places every milestone exactly once, in order', () => {
    const heights = [80, 200, 50, 50, 300, 90, 90, 90, 40]
    for (const perPage of [Infinity, 4, 2, 1]) {
      const pages = paginate(heights, 400, perPage)
      expect(each(pages)).toEqual(heights.map((_, i) => i))
      for (const page of pages) {
        expect(page.length).toBeLessThanOrEqual(perPage)
        if (page.length > 1) expect(page.reduce((sum, i) => sum + heights[i], 0)).toBeLessThanOrEqual(400)
      }
    }
  })
  it('gives a milestone taller than a page a page of its own', () => {
    expect(paginate([100, 900, 100], 400)).toEqual([[0], [1], [2]])
  })
  it('has one empty page for no milestones', () => {
    expect(paginate([], 400)).toEqual([[]])
  })
  it.each(presets.slice(0, 4).map(p => [p.name, p] as const))('large print on %s uses bigger text and at most four per image', (_, preset) => {
    const normal = milestoneMetrics(preset)
    const large = milestoneMetrics(preset, { largePrint: true, writtenStatus: false })
    expect(large.size).toBeGreaterThanOrEqual(normal.size * 1.35)
    expect(large.perPage).toBe(4)
    expect(normal.perPage).toBe(Infinity)
    expect(large.bottom).toBeLessThanOrEqual(logicalSize(preset).h)
  })
})
