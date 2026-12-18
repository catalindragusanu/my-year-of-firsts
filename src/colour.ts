/*
  Caption colours taken from each photo (RD04). The caption background is the photo's
  average colour, darkened or lightened until the caption text reaches 4.5:1 contrast
  (WCAG 1.4.3), so a dark or busy photo still has a readable caption.
*/
export type RGB = [number, number, number]

const channel = (c: number) => { const s = c / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }
export const luminance = ([r, g, b]: RGB) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b)
export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + .05) / (lo + .05)
}
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => Math.round(v + (b[i] - v) * t)) as RGB
const css = ([r, g, b]: RGB) => `rgb(${r} ${g} ${b})`

const WHITE: RGB = [255, 255, 255], BLACK: RGB = [16, 15, 15]

/** A background near the photo's colour and the text colour that reads on it at 4.5:1 or more. */
export function captionColours(average: RGB, minimum = 4.5): { bg: string, fg: string, ratio: number } {
  // Text is white on darker photos and near-black on lighter ones; the background moves away from it.
  const light = luminance(average) > .35
  const fg = light ? BLACK : WHITE, away = light ? WHITE : BLACK
  let bg = average
  for (let t = .1; contrast(bg, fg) < minimum && t <= 1.0001; t += .1) bg = mix(average, away, t)
  return { bg: css(bg), fg: css(fg), ratio: contrast(bg, fg) }
}

/** The average colour of an image, from a small copy of it; null if it cannot be read. */
export function averageColour(image: HTMLImageElement): RGB | null {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 16
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx || !image.naturalWidth) return null
    ctx.drawImage(image, 0, 0, 16, 16)
    const data = ctx.getImageData(0, 0, 16, 16).data
    const sum = [0, 0, 0]
    for (let i = 0; i < data.length; i += 4) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2] }
    canvas.width = canvas.height = 0
    return sum.map(v => Math.round(v / (data.length / 4))) as RGB
  } catch { return null }
}
