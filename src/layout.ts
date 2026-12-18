import { posterPixels, type Paper } from './poster'
export type Preset = {
  name: string
  width: number
  height: number
  /** Phone wallpapers keep the top 22% clear for the clock and the bottom 10% for controls. */
  phone: boolean
  desktop?: boolean
  /** A printed poster (F11): drawn at 150 pixels per inch and downloaded as a PDF. */
  print?: Paper
}

export const presets: readonly Preset[] = [
  { name: 'Phone · 9:16', width: 1080, height: 1920, phone: true },
  { name: 'Tall phone · 6:13', width: 1080, height: 2340, phone: true },
  { name: 'Desktop · Full HD', width: 1920, height: 1080, phone: false, desktop: true },
  { name: 'Desktop · 4K UHD', width: 3840, height: 2160, phone: false, desktop: true },
  { name: 'Instagram / LinkedIn · Portrait', width: 1080, height: 1350, phone: false },
  { name: 'Instagram / LinkedIn · Square', width: 1080, height: 1080, phone: false },
  { name: 'A3 poster · PDF', ...posterPixels('A3'), phone: false, print: 'A3' },
  { name: 'A2 poster · PDF', ...posterPixels('A2'), phone: false, print: 'A2' },
]

export type Rect = { x: number, y: number, w: number, h: number }

/** Desktop exports are drawn at 1920 wide and scaled, so 4K is a sharper Full HD. */
export function logicalSize(preset: Preset): { scale: number, w: number, h: number } {
  // Posters are laid out like a 1080-wide image and drawn sharper, so text keeps its size.
  const scale = preset.desktop ? preset.width / 1920 : preset.print ? preset.width / 1080 : 1
  return { scale, w: preset.width / scale, h: preset.height / scale }
}

/** Area that must stay free of content: the clock and controls on phones. */
export function safeArea(preset: Preset): Rect {
  const { w, h } = logicalSize(preset)
  return preset.phone ? { x: 0, y: h * .22, w, h: h * .68 } : { x: 0, y: 0, w, h }
}

export type BoardLayout = { title: { x: number, y: number }, cells: Rect[] }

/**
 * Board export geometry in logical units: the 2027 title position and one cell per goal.
 * Two columns, in editor order; an unpaired last goal takes the full row.
 */
export function boardLayout(preset: Preset, count: number): BoardLayout {
  const { w, h } = logicalSize(preset)
  const top = preset.desktop ? 425 : preset.phone ? h * .22 : 64
  const left = preset.desktop ? 165 : 64
  const gap = 26
  const start = preset.desktop ? 115 : top + 217
  const end = h - (preset.desktop ? 125 : preset.phone ? h * .1 : 64)
  const inset = preset.desktop ? 600 : 64
  const area = w - inset - (preset.desktop ? 140 : 64)
  const rows = Math.ceil(count / 2)
  const cellH = rows ? (end - start - gap * (rows - 1)) / rows : 0
  const cells = Array.from({ length: count }, (_, index) => {
    const single = count === 1 || (count % 2 !== 0 && index === count - 1)
    const cw = single ? area : (area - gap) / 2
    return {
      x: inset + (single ? 0 : index % 2 * (cw + gap)),
      y: start + Math.floor(index / 2) * (cellH + gap),
      w: cw,
      h: cellH,
    }
  })
  return { title: { x: left, y: top }, cells }
}

/*
  Shared rules for preview and download (RI06). The preview is drawn smaller (RI02) but
  through these same functions, in the same logical units, so its crop, spacing and page
  breaks are those of the downloaded image.
*/

/** The part of an image that fills a w × h box, centred on the focal point px, py (in %). */
export function coverCrop(imageW: number, imageH: number, w: number, h: number, px = 50, py = 50): Rect {
  const scale = Math.max(w / imageW, h / imageH)
  const sw = w / scale, sh = h / scale
  const clamp = (n: number) => Math.max(0, Math.min(100, n)) / 100
  return { x: (imageW - sw) * clamp(px), y: (imageH - sh) * clamp(py), w: sw, h: sh }
}

/**
 * Longest side of a preview, in pixels. The preview is shown at most about 340 CSS pixels
 * wide, so this stays sharp on high-density screens while drawing far fewer pixels.
 */
export const PREVIEW_LONGEST = 960

/** How much smaller the preview is drawn than the download; 1 draws it full size. */
export function previewScale(preset: Preset, longest = PREVIEW_LONGEST): number {
  return Math.min(1, longest / Math.max(preset.width, preset.height))
}

export type WallpaperOptions = {
  /** Larger text and at most four milestones per image (RA01). */
  largePrint: boolean
  /** "Done" or "To do" written beside each mark (RA08). */
  writtenStatus: boolean
  /** Title lettering (RD07). */
  typeStyle?: TypeStyle
  /** A countdown such as "212 days to the end of 2027", drawn with the date it was made (F5). */
  countdown?: string | null
  /** The date shown with the countdown, e.g. "4 June 2027". */
  madeOn?: string
  /** Board images in the collage layout (D6), each goal at its own place. */
  collage?: boolean
}
export const defaultWallpaper: WallpaperOptions = { largePrint: false, writtenStatus: false }

/** Title lettering for exports (RD07): only fonts on the device, so exports work offline. */
export type TypeStyle = 'bold' | 'serif' | 'hand'
export const TYPE_STYLES: readonly (readonly [TypeStyle, string])[] = [['bold', 'Bold'], ['serif', 'Quiet serif'], ['hand', 'Handwritten accent']]
export const SERIF = "Georgia, 'Times New Roman', serif"
export const HAND = "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', 'Chalkboard SE', cursive"

export type MilestoneMetrics = {
  x: number, width: number, top: number, bottom: number
  /** Milestone text size and line height. */
  size: number, lineHeight: number
  /** Space after each milestone. */
  gap: number
  titleSize: number
  /** Most milestones on one image. */
  perPage: number
}

/** Geometry of a goal wallpaper, in logical units. */
export function milestoneMetrics(preset: Preset, options: WallpaperOptions = defaultWallpaper): MilestoneMetrics {
  const { h } = logicalSize(preset)
  const desktop = !!preset.desktop
  const size = options.largePrint ? (desktop ? 44 : 54) : (desktop ? 31 : 38)
  return {
    x: desktop ? 990 : 100,
    width: desktop ? 740 : 880,
    top: desktop ? 118 : Math.ceil(h * .22),
    bottom: desktop ? 936 : Math.floor(h * .89),
    size,
    lineHeight: size + (options.largePrint ? 14 : 11),
    gap: options.largePrint ? 30 : 24,
    titleSize: options.largePrint ? (desktop ? 70 : 72) : (desktop ? 63 : 64),
    perPage: options.largePrint ? 4 : Infinity,
  }
}

/**
 * Splits milestones into numbered images. Each one appears exactly once, in order; a page
 * ends when the next milestone would not fit or the page already holds `perPage`. A
 * milestone taller than a whole page still gets a page of its own.
 */
export function paginate(heights: number[], available: number, perPage = Infinity): number[][] {
  const pages: number[][] = [[]]
  let used = 0
  heights.forEach((height, index) => {
    const page = pages.at(-1)!
    if (page.length && (used + height > available || page.length >= perPage)) { pages.push([index]); used = height; return }
    page.push(index); used += height
  })
  return pages
}
